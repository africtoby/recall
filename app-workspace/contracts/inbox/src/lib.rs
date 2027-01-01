#![no_std]
use soroban_sdk::{
    contract, contractclient, contractimpl, symbol_short, token, xdr::ToXdr, Address, BytesN, Env,
};

#[contractclient(name = "EscrowClient")]
pub trait Escrow {
    fn claim(
        env: Env,
        sponsor: Address,
        campaign_id: BytesN<32>,
        allocation_id: BytesN<32>,
    ) -> i128;
}

#[contract]
pub struct Inbox;

#[contractimpl]
impl Inbox {
    // Each pass allocation pays this immutable Testnet router. Its allocation ID is
    // the inbox verification key. Only its holder can authorize a destination.
    pub fn redeem(
        env: Env,
        sponsor: Address,
        campaign: BytesN<32>,
        inbox: BytesN<32>,
        destination: Address,
        proof: BytesN<64>,
    ) -> i128 {
        destination.require_auth();
        let here = env.current_contract_address();
        assert!(destination != here);
        let message = (
            symbol_short!("RecallV1"),
            env.ledger().network_id(),
            here.clone(),
            sponsor.clone(),
            campaign.clone(),
            inbox.clone(),
            destination.clone(),
        )
            .to_xdr(&env);
        env.crypto().ed25519_verify(&inbox, &message, &proof);
        let escrow = Address::from_str(
            &env,
            "CCDZTEQRXTWMXSAKS4FSD2RMYKEAVNR7K6JJI2CJZHAL5LEZQIO3JIE5",
        );
        let asset = Address::from_str(
            &env,
            "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        );
        let xlm = token::Client::new(&env, &asset);
        let before = xlm.balance(&here);
        let amount = EscrowClient::new(&env, &escrow).claim(&sponsor, &campaign, &inbox);
        assert!(amount > 0 && xlm.balance(&here).checked_sub(before) == Some(amount));
        xlm.transfer(&here, &destination, &amount);
        amount
    }
}
