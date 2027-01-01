use super::*;
use soroban_sdk::{
    testutils::{
        storage::Instance as _, storage::Persistent as _, Address as _, IssuerFlags, Ledger as _,
        MockAuth, MockAuthInvoke,
    },
    token::StellarAssetClient,
    IntoVal,
};

const STROOPS_PER_XLM: i128 = 10_000_000;
const NOW: u64 = 1_000;
const DEADLINE: u64 = NOW + 60;

type MutationResult =
    Result<Result<i128, soroban_sdk::Error>, Result<Error, soroban_sdk::InvokeError>>;

#[derive(Clone)]
struct Fixture {
    env: Env,
    recall: Address,
    asset: Address,
    sponsor: Address,
    recipient: Address,
    campaign_id: BytesN<32>,
}

impl Fixture {
    fn new(balance: i128) -> Self {
        let env = Env::new_with_config(soroban_sdk::testutils::EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.ledger().set_timestamp(NOW);
        env.ledger().set_max_entry_ttl(1_000_000);
        let admin = Address::generate(&env);
        let sponsor = Address::generate(&env);
        let recipient = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(admin);
        // Let the outgoing-transfer test make the local SAC reject a transfer.
        asset.issuer().set_flag(IssuerFlags::RevocableFlag);
        let asset = asset.address();
        StellarAssetClient::new(&env, &asset)
            .mock_all_auths()
            .mint(&sponsor, &balance);
        let recall = env.register(Recall, (&asset,));
        let campaign_id = BytesN::from_array(&env, &[42; 32]);
        Self {
            env,
            recall,
            asset,
            sponsor,
            recipient,
            campaign_id,
        }
    }

    fn client(&self) -> RecallClient<'_> {
        RecallClient::new(&self.env, &self.recall)
    }

    fn input(&self, id: u8, amount: i128) -> AllocationInput {
        AllocationInput {
            id: BytesN::from_array(&self.env, &[id; 32]),
            recipient: self.recipient.clone(),
            amount,
        }
    }

    fn create(&self, inputs: &Vec<AllocationInput>, funded: i128) -> MutationResult {
        self.client()
            .mock_auths(&[MockAuth {
                address: &self.sponsor,
                invoke: &MockAuthInvoke {
                    contract: &self.recall,
                    fn_name: "create",
                    args: (&self.sponsor, &self.campaign_id, DEADLINE, inputs).into_val(&self.env),
                    sub_invokes: &[MockAuthInvoke {
                        contract: &self.asset,
                        fn_name: "transfer",
                        args: (&self.sponsor, &self.recall, funded).into_val(&self.env),
                        sub_invokes: &[],
                    }],
                },
            }])
            .try_create(&self.sponsor, &self.campaign_id, &DEADLINE, inputs)
    }

    fn try_claim(&self, allocation_id: &BytesN<32>) -> MutationResult {
        self.client()
            .mock_auths(&[MockAuth {
                address: &self.recipient,
                invoke: &MockAuthInvoke {
                    contract: &self.recall,
                    fn_name: "claim",
                    args: (&self.sponsor, &self.campaign_id, allocation_id).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_claim(&self.sponsor, &self.campaign_id, allocation_id)
    }

    fn claim(&self, allocation_id: &BytesN<32>) -> i128 {
        self.try_claim(allocation_id).unwrap().unwrap()
    }

    fn try_close(&self) -> MutationResult {
        self.client()
            .mock_auths(&[MockAuth {
                address: &self.sponsor,
                invoke: &MockAuthInvoke {
                    contract: &self.recall,
                    fn_name: "close_expired",
                    args: (&self.sponsor, &self.campaign_id).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_close_expired(&self.sponsor, &self.campaign_id)
    }

    fn balances(&self) -> (i128, i128, i128) {
        let token = TokenClient::new(&self.env, &self.asset);
        (
            token.balance(&self.sponsor),
            token.balance(&self.recall),
            token.balance(&self.recipient),
        )
    }

    fn totals(&self) -> (i128, i128, i128, i128) {
        let campaign = self.client().get_campaign(&self.sponsor, &self.campaign_id);
        assert_eq!(
            campaign.funded,
            campaign.paid + campaign.remaining + campaign.returned
        );
        (
            campaign.funded,
            campaign.paid,
            campaign.remaining,
            campaign.returned,
        )
    }
}

#[test]
fn settles_and_recovers_sdk_token_balances() {
    let xlm = STROOPS_PER_XLM;
    let f = Fixture::new(200 * xlm);
    let first = f.input(1, 50 * xlm);
    let second = f.input(2, 20 * xlm);
    let unpaid = f.input(3, 100 * xlm);
    let inputs = soroban_sdk::vec![&f.env, first.clone(), second.clone(), unpaid.clone()];
    let client = f.client();

    assert_eq!(f.create(&inputs, 170 * xlm), Ok(Ok(170 * xlm)));
    assert_eq!(f.balances(), (30 * xlm, 170 * xlm, 0));
    assert_eq!(f.totals(), (170 * xlm, 0, 170 * xlm, 0));
    assert_eq!(
        client.try_create(&f.sponsor, &f.campaign_id, &DEADLINE, &inputs),
        Err(Ok(Error::CampaignExists))
    );
    assert_eq!(
        client.try_close_expired(&f.sponsor, &f.campaign_id),
        Err(Ok(Error::NotExpired))
    );

    assert_eq!(f.claim(&first.id), 50 * xlm);
    assert_eq!(
        client.try_claim(&f.sponsor, &f.campaign_id, &first.id),
        Err(Ok(Error::AlreadyPaid))
    );
    assert_eq!(f.balances(), (30 * xlm, 120 * xlm, 50 * xlm));
    assert_eq!(f.totals(), (170 * xlm, 50 * xlm, 120 * xlm, 0));

    f.env.ledger().set_timestamp(DEADLINE - 1);
    assert_eq!(f.claim(&second.id), 20 * xlm);
    assert_eq!(f.totals(), (170 * xlm, 70 * xlm, 100 * xlm, 0));
    f.env.ledger().set_timestamp(DEADLINE);
    assert_eq!(
        client.try_claim(&f.sponsor, &f.campaign_id, &unpaid.id),
        Err(Ok(Error::Expired))
    );
    assert_eq!(f.try_close(), Ok(Ok(100 * xlm)));
    assert_eq!(
        client.try_close_expired(&f.sponsor, &f.campaign_id),
        Err(Ok(Error::AlreadyClosed))
    );
    assert_eq!(f.balances(), (130 * xlm, 0, 70 * xlm));
    assert_eq!(f.totals(), (170 * xlm, 70 * xlm, 0, 100 * xlm));
    assert!(
        client
            .get_allocation(&f.sponsor, &f.campaign_id, &first.id)
            .paid
    );
    assert!(
        !client
            .get_allocation(&f.sponsor, &f.campaign_id, &unpaid.id)
            .paid
    );
}

#[test]
fn each_mutation_requires_authorization() {
    let f = Fixture::new(100);
    let input = f.input(1, 40);
    let inputs = soroban_sdk::vec![&f.env, input.clone()];
    let client = f.client();

    assert!(matches!(
        client.try_create(&f.sponsor, &f.campaign_id, &DEADLINE, &inputs),
        Err(Err(_))
    ));
    let create_only = MockAuth {
        address: &f.sponsor,
        invoke: &MockAuthInvoke {
            contract: &f.recall,
            fn_name: "create",
            args: (&f.sponsor, &f.campaign_id, DEADLINE, &inputs).into_val(&f.env),
            sub_invokes: &[],
        },
    };
    assert_eq!(
        client.mock_auths(&[create_only]).try_create(
            &f.sponsor,
            &f.campaign_id,
            &DEADLINE,
            &inputs
        ),
        Err(Ok(Error::TransferFailed))
    );
    assert_eq!(
        client.try_get_campaign(&f.sponsor, &f.campaign_id).err(),
        Some(Ok(Error::CampaignMissing))
    );
    assert_eq!(f.balances(), (100, 0, 0));
    assert_eq!(f.create(&inputs, 40), Ok(Ok(40)));
    assert!(matches!(
        client.try_claim(&f.sponsor, &f.campaign_id, &input.id),
        Err(Err(_))
    ));
    f.env.ledger().set_timestamp(DEADLINE);
    assert!(matches!(
        client.try_close_expired(&f.sponsor, &f.campaign_id),
        Err(Err(_))
    ));
    assert_eq!(f.balances(), (60, 40, 0));
    assert_eq!(f.totals(), (40, 0, 40, 0));
}

#[test]
fn failed_funding_rolls_back_and_can_be_retried() {
    let f = Fixture::new(40);
    let too_much = soroban_sdk::vec![&f.env, f.input(1, 41)];
    assert_eq!(f.create(&too_much, 41), Err(Ok(Error::TransferFailed)));
    assert_eq!(
        f.client()
            .try_get_campaign(&f.sponsor, &f.campaign_id)
            .err(),
        Some(Ok(Error::CampaignMissing))
    );
    assert_eq!(f.balances(), (40, 0, 0));
    assert_eq!(
        f.create(&soroban_sdk::vec![&f.env, f.input(1, 40)], 40),
        Ok(Ok(40))
    );
    assert_eq!(f.balances(), (0, 40, 0));
}

#[test]
fn campaign_and_contract_get_lifetime_at_activation() {
    let f = Fixture::new(100);
    let inputs = soroban_sdk::vec![&f.env, f.input(1, 40)];
    f.env.ledger().set_max_entry_ttl(CAMPAIGN_TTL - 1);
    assert_eq!(f.create(&inputs, 40), Err(Ok(Error::InsufficientLifetime)));
    f.env.ledger().set_max_entry_ttl(CAMPAIGN_TTL);
    assert_eq!(f.create(&inputs, 40), Ok(Ok(40)));
    f.env.as_contract(&f.recall, || {
        let key = DataKey::Campaign(f.sponsor.clone(), f.campaign_id.clone());
        assert_eq!(f.env.storage().persistent().get_ttl(&key), CAMPAIGN_TTL);
        assert_eq!(f.env.storage().instance().get_ttl(), CAMPAIGN_TTL);
    });
}

#[test]
fn exhausted_campaign_has_no_recovery_payout() {
    let f = Fixture::new(40);
    let input = f.input(1, 40);
    let inputs = soroban_sdk::vec![&f.env, input.clone()];
    assert_eq!(f.create(&inputs, 40), Ok(Ok(40)));
    assert_eq!(f.claim(&input.id), 40);
    f.env.ledger().set_timestamp(DEADLINE);
    assert_eq!(
        f.client().try_close_expired(&f.sponsor, &f.campaign_id),
        Err(Ok(Error::Exhausted))
    );
    assert_eq!(f.totals(), (40, 40, 0, 0));
    assert_eq!(f.balances(), (0, 0, 40));
}

#[test]
fn invalid_activation_preserves_balances_and_does_not_reserve_key() {
    let f = Fixture::new(100);
    let client = f.client();
    let empty = Vec::new(&f.env);
    let mut batch = Vec::new(&f.env);
    for id in 0..=MAX_ALLOCATIONS {
        batch.push_back(f.input(id as u8, 1));
    }
    let duplicate = soroban_sdk::vec![&f.env, f.input(1, 11), f.input(1, 12)];
    let zero = soroban_sdk::vec![&f.env, f.input(1, 0)];
    let overflow = soroban_sdk::vec![&f.env, f.input(1, i128::MAX), f.input(2, 1)];
    let valid = soroban_sdk::vec![&f.env, f.input(1, 40)];
    for (inputs, expiry, error) in [
        (&empty, DEADLINE, Error::InvalidBatchSize),
        (&batch, DEADLINE, Error::InvalidBatchSize),
        (&duplicate, DEADLINE, Error::DuplicateAllocation),
        (&zero, DEADLINE, Error::InvalidAmount),
        (&overflow, DEADLINE, Error::AmountOverflow),
        (&valid, NOW - 1, Error::InvalidExpiry),
        (&valid, NOW, Error::InvalidExpiry),
        (&valid, NOW + MAX_CLAIM_SECONDS + 1, Error::InvalidExpiry),
    ] {
        assert_eq!(
            client.try_create(&f.sponsor, &f.campaign_id, &expiry, inputs),
            Err(Ok(error))
        );
        assert!(matches!(
            client.try_get_campaign(&f.sponsor, &f.campaign_id),
            Err(Ok(Error::CampaignMissing))
        ));
        assert_eq!(f.balances(), (100, 0, 0));
    }
    batch.pop_back();
    assert_eq!(f.create(&batch, 10), Ok(Ok(10)));
    assert_eq!(f.totals(), (10, 0, 10, 0));
    assert_eq!(f.balances(), (90, 10, 0));
}

#[test]
fn campaigns_are_isolated_by_sponsor_and_id() {
    let first = Fixture::new(100);
    let other_id = Fixture {
        campaign_id: BytesN::from_array(&first.env, &[81; 32]),
        ..first.clone()
    };
    let other_sponsor = Fixture {
        sponsor: Address::generate(&first.env),
        ..first.clone()
    };
    StellarAssetClient::new(&first.env, &first.asset)
        .mock_all_auths()
        .mint(&other_sponsor.sponsor, &25);
    for (f, amount) in [(&first, 40), (&other_id, 30), (&other_sponsor, 20)] {
        let inputs = soroban_sdk::vec![&f.env, f.input(1, amount)];
        assert_eq!(f.create(&inputs, amount), Ok(Ok(amount)));
        assert_eq!(f.totals(), (amount, 0, amount, 0));
    }
    assert_eq!(first.balances(), (30, 90, 0));
    assert_eq!(first.claim(&first.input(1, 40).id), 40);
    assert_eq!(first.totals(), (40, 40, 0, 0));
    assert_eq!(other_id.totals(), (30, 0, 30, 0));
    assert_eq!(other_sponsor.totals(), (20, 0, 20, 0));
    first.env.ledger().set_timestamp(DEADLINE);
    assert_eq!(other_id.try_close(), Ok(Ok(30)));
    assert_eq!(first.totals(), (40, 40, 0, 0));
    assert_eq!(other_id.totals(), (30, 0, 0, 30));
    assert_eq!(other_sponsor.totals(), (20, 0, 20, 0));
    assert_eq!(first.balances(), (60, 20, 40));
    assert_eq!(other_sponsor.balances(), (5, 20, 40));

    TokenClient::new(&first.env, &first.asset)
        .mock_all_auths()
        .transfer(&first.sponsor, &first.recall, &3);
    assert_eq!(other_sponsor.totals(), (20, 0, 20, 0));
    assert_eq!(other_sponsor.try_close(), Ok(Ok(20)));
    assert_eq!(other_sponsor.totals(), (20, 0, 0, 20));
    assert_eq!(other_sponsor.balances(), (25, 3, 40));
}

#[test]
fn failed_outgoing_transfers_preserve_state_and_can_be_retried() {
    let f = Fixture::new(100);
    let paid = f.input(1, 10);
    let unpaid = f.input(2, 30);
    let inputs = soroban_sdk::vec![&f.env, paid.clone(), unpaid];
    assert_eq!(f.create(&inputs, 40), Ok(Ok(40)));
    let asset = StellarAssetClient::new(&f.env, &f.asset);

    asset.mock_all_auths().set_authorized(&f.recipient, &false);
    assert!(!asset.authorized(&f.recipient));
    assert_eq!(f.try_claim(&paid.id), Err(Ok(Error::TransferFailed)));
    assert_eq!(f.balances(), (60, 40, 0));
    assert_eq!(f.totals(), (40, 0, 40, 0));
    assert!(
        !f.client()
            .get_allocation(&f.sponsor, &f.campaign_id, &paid.id)
            .paid
    );
    asset.mock_all_auths().set_authorized(&f.recipient, &true);
    assert_eq!(f.claim(&paid.id), 10);
    assert_eq!(f.totals(), (40, 10, 30, 0));

    f.env.ledger().set_timestamp(DEADLINE);
    asset.mock_all_auths().set_authorized(&f.sponsor, &false);
    assert!(!asset.authorized(&f.sponsor));
    assert_eq!(f.try_close(), Err(Ok(Error::TransferFailed)));
    assert_eq!(f.balances(), (60, 30, 10));
    assert_eq!(f.totals(), (40, 10, 30, 0));
    asset.mock_all_auths().set_authorized(&f.sponsor, &true);
    assert_eq!(f.try_close(), Ok(Ok(30)));
    assert_eq!(f.totals(), (40, 10, 0, 30));
    assert_eq!(f.balances(), (90, 0, 10));
}
