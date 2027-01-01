#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    Address, BytesN, Env, Map, Vec,
};

const MAX_ALLOCATIONS: u32 = 10;
const MAX_CLAIM_SECONDS: u64 = 24 * 60 * 60;
// Storage lifetime is measured in ledger closes, independent of the Unix deadline.
const CAMPAIGN_TTL: u32 = 400_000;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Asset,
    Campaign(Address, BytesN<32>),
}

#[contracttype]
#[derive(Clone)]
pub struct AllocationInput {
    pub id: BytesN<32>,
    pub recipient: Address,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct Allocation {
    pub recipient: Address,
    pub amount: i128,
    pub paid: bool,
}

#[contracttype]
#[derive(Clone)]
pub struct Campaign {
    pub expires_at: u64,
    pub funded: i128,
    pub paid: i128,
    pub remaining: i128,
    pub returned: i128,
    // The bounded map shares the campaign entry's TTL and is restored with its totals.
    pub allocations: Map<BytesN<32>, Allocation>,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    CampaignExists = 1,
    CampaignMissing = 2,
    AllocationMissing = 3,
    InvalidBatchSize = 4,
    DuplicateAllocation = 5,
    InvalidAmount = 6,
    AmountOverflow = 7,
    InvalidExpiry = 8,
    InsufficientLifetime = 9,
    AlreadyPaid = 10,
    Expired = 11,
    NotExpired = 12,
    AlreadyClosed = 13,
    Exhausted = 14,
    InvalidParty = 15,
    TransferFailed = 16,
}

#[contractevent(data_format = "vec")]
pub struct CampaignCreated {
    #[topic]
    pub sponsor: Address,
    #[topic]
    pub campaign_id: BytesN<32>,
    pub funded: i128,
    pub expires_at: u64,
    pub allocation_count: u32,
}

#[contractevent(data_format = "vec")]
pub struct AllocationPaid {
    #[topic]
    pub sponsor: Address,
    #[topic]
    pub campaign_id: BytesN<32>,
    #[topic]
    pub allocation_id: BytesN<32>,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent(data_format = "vec")]
pub struct CampaignClosed {
    #[topic]
    pub sponsor: Address,
    #[topic]
    pub campaign_id: BytesN<32>,
    pub returned: i128,
}

#[contract]
pub struct Recall;

#[contractimpl]
impl Recall {
    pub fn __constructor(env: Env, asset: Address) {
        env.storage().instance().set(&DataKey::Asset, &asset);
    }

    pub fn create(
        env: Env,
        sponsor: Address,
        campaign_id: BytesN<32>,
        expires_at: u64,
        inputs: Vec<AllocationInput>,
    ) -> Result<i128, Error> {
        let key = DataKey::Campaign(sponsor.clone(), campaign_id.clone());
        let storage = env.storage().persistent();
        if storage.has(&key) {
            return Err(Error::CampaignExists);
        }
        let now = env.ledger().timestamp();
        if expires_at <= now || expires_at - now > MAX_CLAIM_SECONDS {
            return Err(Error::InvalidExpiry);
        }
        if env.storage().max_ttl() < CAMPAIGN_TTL {
            return Err(Error::InsufficientLifetime);
        }
        if inputs.is_empty() || inputs.len() > MAX_ALLOCATIONS {
            return Err(Error::InvalidBatchSize);
        }
        let custody = env.current_contract_address();
        if sponsor == custody {
            return Err(Error::InvalidParty);
        }
        let mut funded = 0i128;
        let mut allocations = Map::new(&env);
        for input in inputs {
            if input.amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            if input.recipient == custody {
                return Err(Error::InvalidParty);
            }
            if allocations.contains_key(input.id.clone()) {
                return Err(Error::DuplicateAllocation);
            }
            funded = funded
                .checked_add(input.amount)
                .ok_or(Error::AmountOverflow)?;
            allocations.set(
                input.id,
                Allocation {
                    recipient: input.recipient,
                    amount: input.amount,
                    paid: false,
                },
            );
        }

        sponsor.require_auth();
        let allocation_count = allocations.len();
        storage.set(
            &key,
            &Campaign {
                expires_at,
                funded,
                paid: 0,
                remaining: funded,
                returned: 0,
                allocations,
            },
        );
        storage.extend_ttl(&key, CAMPAIGN_TTL, CAMPAIGN_TTL);
        env.storage()
            .instance()
            .extend_ttl(CAMPAIGN_TTL, CAMPAIGN_TTL);
        transfer(&env, &sponsor, &custody, funded)?;
        CampaignCreated {
            sponsor,
            campaign_id,
            funded,
            expires_at,
            allocation_count,
        }
        .publish(&env);
        Ok(funded)
    }

    pub fn get_campaign(
        env: Env,
        sponsor: Address,
        campaign_id: BytesN<32>,
    ) -> Result<Campaign, Error> {
        load(&env, &DataKey::Campaign(sponsor, campaign_id))
    }

    pub fn get_allocation(
        env: Env,
        sponsor: Address,
        campaign_id: BytesN<32>,
        allocation_id: BytesN<32>,
    ) -> Result<Allocation, Error> {
        load(&env, &DataKey::Campaign(sponsor, campaign_id))?
            .allocations
            .get(allocation_id)
            .ok_or(Error::AllocationMissing)
    }

    pub fn claim(
        env: Env,
        sponsor: Address,
        campaign_id: BytesN<32>,
        allocation_id: BytesN<32>,
    ) -> Result<i128, Error> {
        let key = DataKey::Campaign(sponsor.clone(), campaign_id.clone());
        let mut campaign = load(&env, &key)?;
        let mut allocation = campaign
            .allocations
            .get(allocation_id.clone())
            .ok_or(Error::AllocationMissing)?;
        if allocation.paid {
            return Err(Error::AlreadyPaid);
        }
        if env.ledger().timestamp() >= campaign.expires_at {
            return Err(Error::Expired);
        }

        allocation.recipient.require_auth();
        let amount = allocation.amount;
        let recipient = allocation.recipient.clone();
        allocation.paid = true;
        campaign.allocations.set(allocation_id.clone(), allocation);
        campaign.paid = campaign
            .paid
            .checked_add(amount)
            .ok_or(Error::AmountOverflow)?;
        campaign.remaining = campaign
            .remaining
            .checked_sub(amount)
            .ok_or(Error::AmountOverflow)?;
        env.storage().persistent().set(&key, &campaign);
        transfer(&env, &env.current_contract_address(), &recipient, amount)?;
        AllocationPaid {
            sponsor,
            campaign_id,
            allocation_id,
            recipient,
            amount,
        }
        .publish(&env);
        Ok(amount)
    }

    pub fn close_expired(
        env: Env,
        sponsor: Address,
        campaign_id: BytesN<32>,
    ) -> Result<i128, Error> {
        let key = DataKey::Campaign(sponsor.clone(), campaign_id.clone());
        let mut campaign = load(&env, &key)?;
        if campaign.returned > 0 {
            return Err(Error::AlreadyClosed);
        }
        if env.ledger().timestamp() < campaign.expires_at {
            return Err(Error::NotExpired);
        }
        if campaign.remaining == 0 {
            return Err(Error::Exhausted);
        }

        sponsor.require_auth();
        let returned = campaign.remaining;
        campaign.remaining = 0;
        campaign.returned = returned;
        env.storage().persistent().set(&key, &campaign);
        transfer(&env, &env.current_contract_address(), &sponsor, returned)?;
        CampaignClosed {
            sponsor,
            campaign_id,
            returned,
        }
        .publish(&env);
        Ok(returned)
    }
}

fn load(env: &Env, key: &DataKey) -> Result<Campaign, Error> {
    env.storage()
        .persistent()
        .get(key)
        .ok_or(Error::CampaignMissing)
}

fn transfer(env: &Env, from: &Address, to: &Address, amount: i128) -> Result<(), Error> {
    let asset: Address = env.storage().instance().get(&DataKey::Asset).unwrap();
    // SAC error codes overlap Recall's lifecycle errors.
    match TokenClient::new(env, &asset).try_transfer(from, to, &amount) {
        Ok(Ok(())) => Ok(()),
        _ => Err(Error::TransferFailed),
    }
}

#[cfg(test)]
mod test;
