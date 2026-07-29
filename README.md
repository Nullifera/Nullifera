# PrivateToken8086

A shielded pool for USDC on Base. You send to an address, the recipient receives, and nothing on chain connects the two wallets.

This repository holds the **contract that custodies the money**, and the addresses to check it against. The circuit, the proving stack, the relayer and the web client are not here. What is here is the part you have to trust with your funds, so it is the part published.

## Live on Base

| | |
|---|---|
| pool | [`0x386eB13D3D8324015Bdc1B0cf3267b75Ceddb00A`](https://basescan.org/address/0x386eB13D3D8324015Bdc1B0cf3267b75Ceddb00A) |
| verifier (Groth16, bn254) | [`0x2D57a33EfCBAeEE738775bB37DCd0dffAde5aF2c`](https://basescan.org/address/0x2D57a33EfCBAeEE738775bB37DCd0dffAde5aF2c) |
| Poseidon hasher | [`0x5343a2e9B34C1FD85953f11125367529F57f6e72`](https://basescan.org/address/0x5343a2e9B34C1FD85953f11125367529F57f6e72) |
| asset | USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| deployed at block | 49,254,271 |
| chain | Base, id 8453 |

Every number below is read from that contract, not from this file. [VERIFY.md](./VERIFY.md) is the list of commands that read them, so you never have to take a word of this on faith.

## What the contract does

**Notes, not balances.** There is no `balanceOf`. Ownership is a commitment `Poseidon(amount, pubkey, blinding, asset)` in a 26 level Merkle tree. Spending publishes a nullifier that cannot be traced back to the note it retired.

**Fixed steps.** Deposits and withdrawals only happen at 1 / 10 / 100 / ... / 100,000,000 USDC. Arbitrary amounts defeat any pool: whoever deposited 137.42 is whoever withdrew 137.42. Nobody chooses the ladder, not even the deployer. `registerToken` reads `decimals()` and derives it, once, permanently.

**A step opens only when the one below it is used.** A step is closed until the step under it holds `UNLOCK_AFTER` = 10 live deposits, so a large withdrawal cannot be the first thing that ever happens at its size.

**Burial.** A note cannot be withdrawn until `BURY_UNDER` = 3 further deposits have landed on top of it. Depositing and withdrawing minutes apart is what gives senders away on pools that allow it. `BURY_TIMEOUT` = 24 hours waives the wait, so a quiet pool delays money and never traps it.

**Fees.** 3% on withdrawal, and the sender pays that one number. Half of it goes to the wallets holding deposits at the step the withdrawal consumed, because depth is what protects a withdrawal, so depth is what earns. The relayer's cut comes out of the same 3%, never on top.

The rate can be changed by the owner up to `MAX_PROTOCOL_FEE_BPS` = 10%, which is a constant in deployed code with no proxy behind it, so it is a ceiling nobody can lift. A raise cannot land on a transaction already signed: every proof carries the rate its sender accepted, and a higher rate makes it revert.

## What the owner can and cannot do

Can: set the fee within the 10% ceiling, hand ownership to another address, set a metadata URI, withdraw the project's accrued half of collected fees.

Cannot: touch a deposit, move anybody's note, block a withdrawal, change a recipient, or upgrade this code. There is no proxy and no admin path to user funds. Read `withdrawProject` in the source: it can only ever pay out `projectOwed`, which is fee accounting, and never principal.

The relayer that signs withdrawals cannot steal either. The recipient address is bound into the proof through `extDataHash`; changing it reverts. All a relayer can do is refuse or delay.

## What is not hidden

Both ends of a transfer are public and always will be. Paying an ordinary wallet means calling a real ERC20 transfer, and a transfer names the address it pays. What is hidden is the **link** between the deposit and the payout.

Also visible: that you used the pool at all, and the amounts, since the step ladder makes every deposit identical rather than invisible. A withdrawal pays out 97% of a step, so a destination holding 0.97 of what some wallet deposited is a match anyone can compute. Split across days or destinations if that matters to you.

## Honest state

- **Unaudited.** No firm has looked at this contract or the circuit.
- **The trusted setup has one contributor.** Whoever holds that file can forge a proof and drain the pool. Until the ceremony is redone with independent participants, that is a real key held by a real person.
- **The crowd is small.** Burial removes the timing attack; it does not conjure up depositors. Check what the pool actually holds before sending an amount you would mind seeing traced.
- **ERC-8086 is a Draft.** The interface can still change.
- **USDC only**, and six decimal stablecoins only. The circuit caps amounts below 2^64, so with 18 decimals the smallest step would be a whole ETH.

Send what you can afford to lose.
