pragma circom 2.1.6;

// ============================================================================
// transfer.circom — the ZK core of PrivateToken8086
//
// ⚠️  COMPILED AND DEPLOYED, AND CARRYING REAL MONEY — BUT UNAUDITED, AND THE
//     TRUSTED SETUP HAS ONE CONTRIBUTOR. Whoever holds that file can forge a
//     proof. Read the limits in the README before you put anything in.
//
// Proves: "I own these notes, they are in the tree, I am not spending them
// twice, and I am not creating money" — without revealing which notes, how
// much, who sent it or who receives it.
// ============================================================================

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/mux1.circom";

// ---------------------------------------------------------------------------
// Walk from the leaf up to the Merkle root.
// pathIndices[i] = 0  =>  the current branch sits on the LEFT.
// ---------------------------------------------------------------------------
template MerkleProof(levels) {
    signal input leaf;
    signal input pathElements[levels];
    signal input pathIndices[levels];
    signal output root;

    component hasher[levels];
    component mux[levels];
    signal cur[levels + 1];

    cur[0] <== leaf;

    for (var i = 0; i < levels; i++) {
        // force pathIndices[i] to be 0 or 1 only.
        // DROP THIS LINE: declare any index and you can forge a path to the root.
        pathIndices[i] * (1 - pathIndices[i]) === 0;

        mux[i] = MultiMux1(2);
        mux[i].c[0][0] <== cur[i];
        mux[i].c[0][1] <== pathElements[i];
        mux[i].c[1][0] <== pathElements[i];
        mux[i].c[1][1] <== cur[i];
        mux[i].s <== pathIndices[i];

        hasher[i] = Poseidon(2);
        hasher[i].inputs[0] <== mux[i].out[0];
        hasher[i].inputs[1] <== mux[i].out[1];

        cur[i + 1] <== hasher[i].out;
    }

    root <== cur[levels];
}

// ---------------------------------------------------------------------------
// Transaction — MULTI-ASSET (many tokens share one pool)
//   levels : depth of the note tree
//   nIns   : notes spent
//   nOuts  : notes created
//
// note = Poseidon(amount, pubkey, blinding, asset)
// pubkey = Poseidon(privkey)
// nullifier = Poseidon(privkey, leafIndex, commitment)
//
// Every note in the SAME tx must carry the same `txAsset`. Without that
// constraint you deposit a junk token and withdraw USDC.
// `txAsset` is SECRET -> from outside, an internal transfer looks identical
// for every token. Only a deposit or withdrawal (publicAmount != 0) reveals
// the token, because the contract has to make a real transfer.
// ---------------------------------------------------------------------------
template Transaction(levels, nIns, nOuts) {

    // ---------------- PUBLIC — what the contract sees ----------------
    signal input root;                    // on-chain note tree root
    signal input publicAmount;            // 0 = internal; >0 deposit; p-x = withdraw x
    signal input publicAsset;             // token of the deposit/withdrawal (ERC-20 address)
    signal input extDataHash;             // hash(recipient, fee, relayer)
    signal input inNullifier[nIns];       // nullifiers — recorded on chain against double spends
    signal input outCommitment[nOuts];    // new notes, inserted into the tree by the contract

    // ---------------- BÍ MẬT ----------------
    signal input txAsset;                 // token of this tx — NEVER revealed

    // notes being spent
    signal input inAmount[nIns];
    signal input inPrivateKey[nIns];
    signal input inBlinding[nIns];
    signal input inAsset[nIns];
    signal input inPathElements[nIns][levels];
    signal input inPathIndices[nIns][levels];

    // notes being created
    signal input outAmount[nOuts];
    signal input outPubkey[nOuts];        // recipient public keys
    signal input outBlinding[nOuts];

    component inKey[nIns];
    component inCommit[nIns];
    component inNull[nIns];
    component inTree[nIns];
    component inIdx[nIns];
    component inRange[nIns];
    component isDummy[nIns];

    signal sumIn[nIns + 1];
    sumIn[0] <== 0;

    for (var i = 0; i < nIns; i++) {

        // (1) OWNERSHIP — the pubkey derives from the private key.
        //     Without the privkey the commitment cannot be rebuilt.
        inKey[i] = Poseidon(1);
        inKey[i].inputs[0] <== inPrivateKey[i];

        // (2) COMMITMENT — rebuilt from the secret data, asset INCLUDED.
        inCommit[i] = Poseidon(4);
        inCommit[i].inputs[0] <== inAmount[i];
        inCommit[i].inputs[1] <== inKey[i].out;
        inCommit[i].inputs[2] <== inBlinding[i];
        inCommit[i].inputs[3] <== inAsset[i];

        // (3) RANGE CHECK — 0 <= amount < 2^64.
        //     DROP THIS LINE: sums wrap around the field p (~2^254) -> money
        //     minted from nothing while "in == out" still holds. The compiler stays silent.
        inRange[i] = Num2Bits(64);
        inRange[i].in <== inAmount[i];

        // (4) fold pathIndices into a leaf index, so the nullifier is unique
        //     per position even for two notes with identical contents.
        inIdx[i] = Bits2Num(levels);
        for (var j = 0; j < levels; j++) {
            inIdx[i].in[j] <== inPathIndices[i][j];
        }

        // (5) NULLIFIER — published on chain, but it cannot be traced back
        //     to whichever commitment was just spent.
        inNull[i] = Poseidon(3);
        inNull[i].inputs[0] <== inPrivateKey[i];
        inNull[i].inputs[1] <== inIdx[i].out;
        inNull[i].inputs[2] <== inCommit[i].out;
        inNull[i].out === inNullifier[i];

        // (6) MEMBERSHIP — the note must be in the tree.
        //     Except dummy notes (amount = 0), used to pad up to nIns.
        inTree[i] = MerkleProof(levels);
        inTree[i].leaf <== inCommit[i].out;
        for (var j = 0; j < levels; j++) {
            inTree[i].pathElements[j] <== inPathElements[i][j];
            inTree[i].pathIndices[j]  <== inPathIndices[i][j];
        }
        isDummy[i] = IsZero();
        isDummy[i].in <== inAmount[i];
        // amount != 0  =>  the root must match
        (inTree[i].root - root) * (1 - isDummy[i].out) === 0;

        // (7) SAME ASSET — a real note must carry the token of this tx.
        //     DROP THIS LINE: deposit a junk token, withdraw USDC.
        //     Dummy notes (amount = 0) are skipped, they add nothing to the sum.
        (inAsset[i] - txAsset) * (1 - isDummy[i].out) === 0;

        sumIn[i + 1] <== sumIn[i] + inAmount[i];
    }

    component outCommit[nOuts];
    component outRange[nOuts];
    signal sumOut[nOuts + 1];
    sumOut[0] <== 0;

    for (var i = 0; i < nOuts; i++) {
        // range check on the outputs too, otherwise negative notes (field wrap) are possible
        outRange[i] = Num2Bits(64);
        outRange[i].in <== outAmount[i];

        // outputs ALWAYS carry the tx token, no exception, dummies included
        outCommit[i] = Poseidon(4);
        outCommit[i].inputs[0] <== outAmount[i];
        outCommit[i].inputs[1] <== outPubkey[i];
        outCommit[i].inputs[2] <== outBlinding[i];
        outCommit[i].inputs[3] <== txAsset;
        outCommit[i].out === outCommitment[i];

        sumOut[i + 1] <== sumOut[i] + outAmount[i];
    }

    // (8) VALUE CONSERVATION — inputs + deposit = outputs.
    //     publicAmount is a field element: deposit x -> x, withdraw x -> p - x.
    //     ⚠️ THE CONTRACT MUST CHECK publicAmount sits in a valid range
    //        (x < 2^64 or p - x < 2^64). The circuit does NOT check that.
    sumIn[nIns] + publicAmount === sumOut[nOuts];

    // (9) A DEPOSIT OR WITHDRAWAL MUST NAME THE RIGHT TOKEN.
    //     publicAmount != 0  =>  txAsset == publicAsset.
    //     publicAmount == 0 (internal transfer) => publicAsset is unconstrained,
    //     and the contract MUST ignore it and touch no token at all.
    publicAmount * (txAsset - publicAsset) === 0;

    // (10) LOCK extDataHash INTO THE PROOF — stops a relayer rewriting the
    //      recipient or fee in flight while the proof still verifies.
    //      Squared so the optimiser does not discard an "unused" signal.
    signal extDataSquare;
    extDataSquare <== extDataHash * extDataHash;
}

// The public list must MATCH THE ORDER of the Solidity verifier. Reordering
// means valid proofs get rejected, or worse: bad proofs get accepted.
component main {
    public [root, publicAmount, publicAsset, extDataHash, inNullifier, outCommitment]
} = Transaction(26, 2, 2);
