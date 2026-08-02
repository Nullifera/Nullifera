# Check it yourself

Nothing here needs a wallet, a key, or trust in the README. Any RPC for the chain will do; these use the public Robinhood Chain endpoint.

```bash
POOL=0x2652881F312218D0443ed4224F33050596D1C7a3
USDG=0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168
RPC=https://rpc.mainnet.chain.robinhood.com
```

You are on the right chain when this says `4663`:

```bash
cast chain-id --rpc-url $RPC
```

## The wiring is what this repo says it is

```bash
cast call $POOL "verifier()(address)" --rpc-url $RPC
cast call $POOL "hasher()(address)"   --rpc-url $RPC
cast call $POOL "owner()(address)"    --rpc-url $RPC
```

Expect `0x2D57a33EfCBAeEE738775bB37DCd0dffAde5aF2c`, `0x5343a2e9B34C1FD85953f11125367529F57f6e72`, and `0x7a36EcBf12931A47384637bEc6cCD97707cCc7Ce`.

Without foundry, the same call over JSON-RPC — `eth_call` with the 4 byte selector of `owner()`:

```bash
curl -s $RPC -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0x2652881F312218D0443ed4224F33050596D1C7a3","data":"0x8da5cb5b"},"latest"]}'
```

## Where it came from

```bash
cast tx 0xe556f31618e67fdd1e789c8eba52df4171322e736b8e178e8c056696b19fcfa7 --rpc-url $RPC
cast receipt 0xe556f31618e67fdd1e789c8eba52df4171322e736b8e178e8c056696b19fcfa7 --rpc-url $RPC
```

Block 24,719,626, 2026-08-01T03:33:58Z, sent by `0x7a36EcBf12931A47384637bEc6cCD97707cCc7Ce`, and the contract it created is `$POOL`. Nothing has been deployed to that address since; there is no proxy in front of it.

## The rules cannot be changed out from under you

```bash
cast call $POOL "protocolFeeBps()(uint16)"       --rpc-url $RPC   # 300 = 3%
cast call $POOL "MAX_PROTOCOL_FEE_BPS()(uint16)" --rpc-url $RPC   # 1000, a constant
cast call $POOL "REFUND_FEE_BPS()(uint16)"       --rpc-url $RPC   # 100 = 1%
cast call $POOL "REFUND_WINDOW()(uint256)"       --rpc-url $RPC   # 604800 seconds
cast call $POOL "BURY_UNDER()(uint32)"           --rpc-url $RPC   # 0 on this pool
cast call $POOL "BURY_TIMEOUT()(uint256)"        --rpc-url $RPC   # 86400 seconds
cast call $POOL "UNLOCK_AFTER()(uint32)"         --rpc-url $RPC   # 10 deposits
cast call $POOL "LEVELS()(uint32)"               --rpc-url $RPC   # 26
```

`MAX_PROTOCOL_FEE_BPS`, `REFUND_FEE_BPS`, `BURY_TIMEOUT` and `LEVELS` are `constant`; `BURY_UNDER`, `UNLOCK_AFTER` and `REFUND_WINDOW` are `immutable`. They live in deployed code. There is no proxy, so no owner and no upgrade can move them.

`BURY_UNDER` reading 0 is not a mistake: this pool enforces no burial wait in the contract.

## The ladder nobody chose

```bash
cast call $POOL "denominations(address)(uint256[])" $USDG --rpc-url $RPC
```

Nine steps, `1e6` to `1e14` in base units, derived from `decimals()` when the token was registered:

```bash
cast call $USDG "decimals()(uint8)" --rpc-url $RPC   # 6
```

## How much is really in there

```bash
cast call $USDG "balanceOf(address)(uint256)" $POOL --rpc-url $RPC
cast call $POOL "nextIndex()(uint32)"                --rpc-url $RPC   # notes in the tree
cast call $POOL "liveDeposits(address,uint256)(uint32)" $USDG 1000000 --rpc-url $RPC
cast call $POOL "isOpen(address,uint256)(bool)"        $USDG 10000000 --rpc-url $RPC
```

Read these before sending. The crowd is the part cryptography cannot supply, and the pool will tell you exactly how large it is.

## The deployed bytecode is this source

The explorer does **not** have the source. Ask it and it says so:

```bash
curl -s https://robinhoodchain.blockscout.com/api/v2/smart-contracts/0x2652881F312218D0443ed4224F33050596D1C7a3 \
  | grep -o '"is_verified":[a-z]*'
```

`"is_verified":false`. So do it yourself rather than trusting a green tick that is not there:

```bash
forge build
cast code $POOL --rpc-url $RPC
```

Compare the runtime bytecode against a local build of `contracts/PrivacyTokenV2.sol`. The constructor takes `(verifier, hasher, configURI, unlockAfter, buryUnder, refundWindow, shareWindow)`, all of which are readable on chain except the URI, which `privacyConfigURI()` returns anyway. Metadata hashes differ between machines; the code before the metadata does not.

The verifier is the other half of the same check: `circuits/transfer.circom` compiles to `Transaction(26, 2, 2)`, and snarkjs turns its proving key into the Solidity in `contracts/Verifier.sol`. Regenerate it and compare against `cast code` at the verifier address. Note that a matching verifier proves the circuit is the one deployed, and proves nothing about who holds the setup: that ceremony has one contributor.

## The earlier pool on Base

Still deployed, running `contracts/PrivacyToken.sol`, different parameters:

```bash
POOL=0x386eB13D3D8324015Bdc1B0cf3267b75Ceddb00A
USDC=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
RPC=https://mainnet.base.org
```

Every read above works there too, except `REFUND_FEE_BPS` and `REFUND_WINDOW`, which that version does not have. `BURY_UNDER` reads 3.

A real withdrawal on that pool, decoded:

```bash
cast receipt 0x938965197dce4ec22f8907bca77b0beb645c57ce9f53db1589ccd46665a21c66 --rpc-url $RPC
```

Block 49,271,571. Two transfers out of the pool: 0.97 USDC to the destination, 0.01 USDC to the relayer that paid the gas, out of the 3% and not on top of it. The transaction is signed by the relayer, so the sender's wallet appears nowhere in it. 1,389,468 gas, of which the proof verification is 235,455 and the rest is 26 on chain Poseidon hashes inserting into the tree.
