# Nullifera

**[nullifera.app](https://nullifera.app)**

A shielded pool for stablecoins. You send to an address, the recipient receives, and nothing on chain connects the two wallets.

This repository holds the parts you have to trust with your funds: the **contract that custodies the money**, the **circuit** that decides which proofs it accepts, and the **SDK** that builds and reads notes. The web client and the relayer are not here.

## Live on Robinhood Chain

| | |
|---|---|
| pool (`PrivacyTokenV2.sol`) | [`0x2652881F312218D0443ed4224F33050596D1C7a3`](https://robinhoodchain.blockscout.com/address/0x2652881F312218D0443ed4224F33050596D1C7a3) |
| verifier (Groth16, bn254) | [`0x2D57a33EfCBAeEE738775bB37DCd0dffAde5aF2c`](https://robinhoodchain.blockscout.com/address/0x2D57a33EfCBAeEE738775bB37DCd0dffAde5aF2c) |
| Poseidon hasher | [`0x5343a2e9B34C1FD85953f11125367529F57f6e72`](https://robinhoodchain.blockscout.com/address/0x5343a2e9B34C1FD85953f11125367529F57f6e72) |
| asset | USDG [`0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`](https://robinhoodchain.blockscout.com/address/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168), 6 decimals |
| created in block | 24,719,626, at 2026-08-01T03:33:58Z |
| creation tx | [`0xe556f31618e67fdd1e789c8eba52df4171322e736b8e178e8c056696b19fcfa7`](https://robinhoodchain.blockscout.com/tx/0xe556f31618e67fdd1e789c8eba52df4171322e736b8e178e8c056696b19fcfa7) |
| deployer and owner | [`0x7a36EcBf12931A47384637bEc6cCD97707cCc7Ce`](https://robinhoodchain.blockscout.com/address/0x7a36EcBf12931A47384637bEc6cCD97707cCc7Ce) |
| chain | Robinhood Chain, id 4663 |

Every number below is read from that contract, not from this file. [VERIFY.md](./VERIFY.md) is the list of commands that read them, so you never have to take a word of this on faith.

The contract is **not source-verified on the explorer**. Compile the source in this repository and compare the runtime bytecode yourself; VERIFY.md says how.

## What is published here, and what is not

Published:

- `contracts/PrivacyTokenV2.sol` — the code deployed at the pool address above.
- `circuits/transfer.circom` — the circuit the verifier was generated from.
- `sdk/` — note packing, encryption, key derivation and the Merkle tree, the same ones the contract and the circuit assume.
- `contracts/PrivacyToken.sol`, `contracts/IZRC20.sol`, `contracts/Verifier.sol`, and `deployments/` for both pools.

Not published: the web client and the relayer. Neither can take your money and neither is needed to read the chain, but they are the parts that decide *how* a payment is shaped, and they stay closed.

## What the contract does

**Notes, not balances.** There is no `balanceOf`. Ownership is a commitment `Poseidon(amount, pubkey, blinding, asset)` in a 26 level Merkle tree. Spending publishes a nullifier that cannot be traced back to the note it retired.

**Fixed steps.** Deposits and withdrawals only happen at 1 / 10 / 100 / ... / 100,000,000 USDG. Arbitrary amounts defeat any pool: whoever deposited 137.42 is whoever withdrew 137.42. Nobody chooses the ladder, not even the deployer. `registerToken` reads `decimals()` and derives it, once, permanently.

**A step opens only when the one below it is used.** A step is closed until the step under it holds `UNLOCK_AFTER` = 10 live deposits, so a large withdrawal cannot be the first thing that ever happens at its size.

**No burial wait on this pool.** `BURY_UNDER` is 0 here, so the contract imposes no delay between a deposit and the spend that follows it. What replaces it lives in the client, which obtains margin before spending a fresh note. How it does that is not published.

**Refunds.** Whoever deposited can take that money back out, to the address that put it in, within `REFUND_WINDOW` = 604,800 seconds. A refund pays an address that was already public the moment the deposit happened, so it hides nothing new and waits for nothing.

**Call bonds.** A wallet can ask for a step to be filled. Asking in the open tells watchers that this wallet intends to send money out, so the ask can instead be backed by a bond identified by a hash rather than an address, opened by a proof like any other spend. Opening one costs no fee.

## Fees

| | |
|---|---|
| deposit into the pool | 0 |
| cancel your own deposit, nobody answered your call | 0% |
| cancel your own deposit, somebody answered | 1% — half to whoever answered, half to the project (`REFUND_FEE_BPS = 100`) |
| recipient withdraws money paid to them | 3% — the relayer's fee comes out of this, the remainder splits between the depositors at that step and the project |
| opening a call bond | 0 |
| paying inside the pool | fee is impossible; the contract reverts `FeeNotAllowed` when `publicAmount == 0` |

The 3% can be moved by the owner up to `MAX_PROTOCOL_FEE_BPS` = 1000, which is 10% and a constant in deployed bytecode with no proxy behind it, so it is a ceiling nobody can lift. A raise cannot land on a transaction already signed: every proof carries the rate its sender accepted, and a higher rate makes it revert.

## What the owner can and cannot do

Can: set the fee within the 10% ceiling, hand ownership to another address, set a metadata URI, withdraw the project's accrued half of collected fees.

Cannot: touch a deposit, move anybody's note, block a withdrawal, change a recipient, or upgrade this code. There is no proxy and no admin path to user funds. Read `withdrawProject` in the source: it can only ever pay out `projectOwed`, which is fee accounting, and never principal.

The relayer that signs withdrawals cannot steal either. The recipient address is bound into the proof through `extDataHash`; changing it reverts. All a relayer can do is refuse or delay.

## What is not hidden

Both ends of a transfer are public and always will be. Paying an ordinary wallet means calling a real ERC20 transfer, and a transfer names the address it pays. What is hidden is the **link** between the deposit and the payout.

Also visible: that you used the pool at all, and the amounts, since the step ladder makes every deposit identical rather than invisible. A withdrawal pays out 97% of a step, so a destination holding 0.97 of what some wallet deposited is a match anyone can compute. Split across days or destinations if that matters to you.

## The circuit

`circuits/transfer.circom` instantiates `Transaction(26, 2, 2)`: two inputs, two outputs, 26 tree levels, Groth16 over bn254. It proves that the inputs exist in the tree, that they are not being spent twice, that the sums balance, and that the recipient and the fee cannot be rewritten in flight, without revealing which notes, how much, who sent it or who receives it. The trusted setup behind the deployed verifier has one contributor, and the circuit is unaudited.

## Earlier deployment on Base

The first pool is still deployed. It runs `contracts/PrivacyToken.sol`, the version before refunds, call bonds and tree rollover, so undoing a deposit there costs the full 3%, and its `BURY_UNDER` is 3, which means it does make you wait.

| | |
|---|---|
| pool (`PrivacyToken.sol`) | [`0x386eB13D3D8324015Bdc1B0cf3267b75Ceddb00A`](https://basescan.org/address/0x386eB13D3D8324015Bdc1B0cf3267b75Ceddb00A) |
| verifier | [`0x2D57a33EfCBAeEE738775bB37DCd0dffAde5aF2c`](https://basescan.org/address/0x2D57a33EfCBAeEE738775bB37DCd0dffAde5aF2c) |
| Poseidon hasher | [`0x5343a2e9B34C1FD85953f11125367529F57f6e72`](https://basescan.org/address/0x5343a2e9B34C1FD85953f11125367529F57f6e72) |
| asset | USDC [`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`](https://basescan.org/address/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913) |
| chain | Base, id 8453 |

Details in [`deployments/base-8453.json`](./deployments/base-8453.json). The live pool is in [`deployments/robinhood-4663.json`](./deployments/robinhood-4663.json).

## Honest state

- **Unaudited.** No firm has looked at this contract or the circuit.
- **The trusted setup has one contributor.** Whoever holds that file can forge a proof and drain the pool. Until the ceremony is redone with independent participants, that is a real key held by a real person.
- **The crowd is small.** No amount of cryptography conjures up depositors. Check what the pool actually holds before sending an amount you would mind seeing traced.
- **ERC-8086 is a Draft.** The interface can still change.
- **Six decimal tokens only.** The circuit caps amounts below 2^64, so with 18 decimals the smallest step would be a whole ETH.
- **Not source-verified on the explorer.** Nobody has published the source there. Check the bytecode against this repository instead.

Send what you can afford to lose.
