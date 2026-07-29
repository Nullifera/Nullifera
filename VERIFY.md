# Check it yourself

Nothing here needs a wallet, a key, or trust in the README. Any RPC will do; these use the public Base endpoint.

```bash
POOL=0x386eB13D3D8324015Bdc1B0cf3267b75Ceddb00A
USDC=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
RPC=https://mainnet.base.org
```

## The wiring is what this repo says it is

```bash
cast call $POOL "verifier()(address)" --rpc-url $RPC
cast call $POOL "hasher()(address)"   --rpc-url $RPC
cast call $POOL "owner()(address)"    --rpc-url $RPC
```

## The rules cannot be changed out from under you

```bash
cast call $POOL "protocolFeeBps()(uint16)"       --rpc-url $RPC   # 300 = 3%
cast call $POOL "MAX_PROTOCOL_FEE_BPS()(uint16)" --rpc-url $RPC   # 1000, a constant
cast call $POOL "BURY_UNDER()(uint32)"           --rpc-url $RPC   # 3 deposits
cast call $POOL "BURY_TIMEOUT()(uint256)"        --rpc-url $RPC   # 86400 seconds
cast call $POOL "UNLOCK_AFTER()(uint256)"        --rpc-url $RPC   # 10 deposits
cast call $POOL "LEVELS()(uint32)"               --rpc-url $RPC   # 26
```

`MAX_PROTOCOL_FEE_BPS` and `LEVELS` are `constant`, and `BURY_UNDER` and `UNLOCK_AFTER` are `immutable`. They live in deployed code. There is no proxy, so no owner and no upgrade can move them.

## The ladder nobody chose

```bash
cast call $POOL "denominations(address)(uint256[])" $USDC --rpc-url $RPC
```

Nine steps, `1e6` to `1e14` in base units, derived from `decimals()` when the token was registered.

## How much is really in there

```bash
cast call $USDC "balanceOf(address)(uint256)" $POOL --rpc-url $RPC
cast call $POOL "nextIndex()(uint32)"                --rpc-url $RPC   # notes in the tree
cast call $POOL "liveDeposits(address,uint256)(uint32)" $USDC 1000000 --rpc-url $RPC
cast call $POOL "isOpen(address,uint256)(bool)"        $USDC 10000000 --rpc-url $RPC
```

Read these before sending. The crowd is the part cryptography cannot supply, and the pool will tell you exactly how large it is.

## A real withdrawal, decoded

```bash
cast receipt 0x938965197dce4ec22f8907bca77b0beb645c57ce9f53db1589ccd46665a21c66 --rpc-url $RPC
```

Block 49,271,571. Two transfers out of the pool: 0.97 USDC to the destination, 0.01 USDC to the relayer that paid the gas, out of the 3% and not on top of it. The transaction is signed by the relayer, so the sender's wallet appears nowhere in it. 1,389,468 gas, of which the proof verification is 235,455 and the rest is 26 on chain Poseidon hashes inserting into the tree.

## The deployed bytecode is this source

```bash
forge build
cast code $POOL --rpc-url $RPC
```

Compare the runtime bytecode against a local build of `contracts/PrivacyToken.sol`. The constructor takes `(verifier, hasher, configURI, unlockAfter, buryUnder)`, and the deployed values of all but the URI are readable above. Metadata hashes differ between machines; the code before the metadata does not.
