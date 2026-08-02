// Notes: packing, encryption, and finding your own money on a public chain.
const nacl = require("tweetnacl");
const crypto = require("crypto");
const { Keypair, toBytes32 } = require("./keypair");

/// Eight bytes of tag, and one byte to say the tag is there.
///
/// WHY SO SHORT. The tag is a hint, not a proof: the commitment check below is
/// what actually decides a note is yours. Eight bytes are enough to skip almost
/// every note that is not, and short enough that publishing one leaks nothing
/// useful about how many notes an owner has.
const TAG_BYTES = 8;
const TAG_VERSION = 1;

/// An owner's own tag for one of their commitments.
///
/// Keyed by tagKey, which never leaves the browser, so to anybody else this is
/// eight random bytes and two notes of one owner carry unrelated tags.
function tagFor(tagKey, commitment) {
    return crypto
        .createHash("sha256")
        .update(Buffer.from(tagKey))
        .update(toBytes32(BigInt(commitment)))
        .digest()
        .subarray(0, TAG_BYTES);
}

/// 8 amount + 32 blinding + 20 asset. Fixed width, so every encrypted note is
/// exactly the same size on chain and its length says nothing about its value.
const PLAIN_LEN = 60;

function packNote({ amount, blinding, asset }) {
    const b = Buffer.alloc(PLAIN_LEN);
    b.writeBigUInt64BE(BigInt(amount), 0);
    toBytes32(BigInt(blinding)).copy(b, 8);
    Buffer.from(BigInt(asset).toString(16).padStart(40, "0"), "hex").copy(b, 40);
    return b;
}

function unpackNote(b) {
    if (b.length !== PLAIN_LEN) throw new Error("wrong note length");
    return {
        amount: b.readBigUInt64BE(0),
        blinding: BigInt("0x" + b.subarray(8, 40).toString("hex")),
        asset: BigInt("0x" + b.subarray(40, 60).toString("hex")),
    };
}

/// Encrypt a note to whoever owns `address`.
///
/// A FRESH EPHEMERAL KEY EVERY TIME. That is what stops two notes sent to the
/// same person from being linkable: the sender's long-term key never appears,
/// so there is nothing common between the two payloads to match on.
///
/// The tag is added only when the writer is also the reader, a deposit or the
/// change from a withdrawal. Tagging a note you send to somebody else would
/// publish a value only you can compute against a note only they can open.
function encryptNote(address, note, opts = {}) {
    const { encPubKey } = Keypair.parseAddress(address);
    const eph = nacl.box.keyPair();
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    const boxed = nacl.box(packNote(note), nonce, encPubKey, eph.secretKey);
    const body = Buffer.concat([
        Buffer.from(eph.publicKey),
        Buffer.from(nonce),
        Buffer.from(boxed),
    ]);

    // EVERY NOTE IS THE SAME LENGTH, tagged or not.
    //
    // The tag used to be added only for notes this wallet writes to itself, so a
    // payment to somebody else came out nine bytes shorter. MEASURED on Sepolia,
    // an internal transfer: leaf 472 at 132 bytes, leaf 473 at 141. Nothing in
    // there says who was paid — but the pair of lengths says a third party WAS
    // paid, which separates a real payment from a wallet shuffling its own notes.
    // A transaction that hides its recipient and then announces that it has one
    // is only half doing the job.
    //
    // So a note to somebody else carries eight random bytes where the tag would
    // be. They cannot be told apart from a real tag: a tag is keyed by a secret,
    // and to anyone without that secret it is already indistinguishable from
    // noise. The recipient finds the note by opening it, which is what they had
    // to do anyway.
    const tag = opts.tagKey
        ? tagFor(opts.tagKey, requireCommitment(opts))
        : crypto.randomBytes(TAG_BYTES);
    return (
        "0x" +
        Buffer.concat([Buffer.from([TAG_VERSION]), tag, body]).toString("hex")
    );
}

function requireCommitment(opts) {
    if (opts.commitment === undefined) throw new Error("tagKey needs the commitment");
    return opts.commitment;
}

/// Split an on-chain payload into its optional tag and its ciphertext.
///
/// LENGTH IS THE DISCRIMINATOR, not a flag anybody can lie about: a tagged note
/// is exactly 1 + 8 bytes longer than an untagged one. Anything else is not ours
/// and gets `{ tag: null, body: null }` rather than an exception, because the
/// pool is public and the scanner will meet payloads written by other tools.
function splitNote(hex) {
    const b = Buffer.from(String(hex).replace(/^0x/, ""), "hex");
    const bodyLen = 32 + nacl.box.nonceLength + PLAIN_LEN + nacl.box.overheadLength;
    if (b.length === bodyLen) return { tag: null, body: b };
    if (b.length === 1 + TAG_BYTES + bodyLen && b[0] === TAG_VERSION) {
        return { tag: b.subarray(1, 1 + TAG_BYTES), body: b.subarray(1 + TAG_BYTES) };
    }
    return { tag: null, body: null };
}

function tryDecryptNote(keypair, hex) {
    try {
        const { body } = splitNote(hex);
        if (!body) return null;
        const ephPub = body.subarray(0, 32);
        const nonce = body.subarray(32, 32 + nacl.box.nonceLength);
        const boxed = body.subarray(32 + nacl.box.nonceLength);
        const open = nacl.box.open(boxed, nonce, ephPub, keypair.encSecretKey);
        return open ? unpackNote(Buffer.from(open)) : null;
    } catch {
        return null;
    }
}

function commitmentOf(poseidon, { amount, pubKey, blinding, asset }) {
    return poseidon.F.toObject(
        poseidon([BigInt(amount), BigInt(pubKey), BigInt(blinding), BigInt(asset)])
    );
}

/// Every note in `notes` that belongs to `keypair`.
///
/// TWO GATES, AND THE SECOND ONE IS THE REAL ONE. The tag skips notes cheaply;
/// the recomputed commitment is what proves ownership. A forged payload that
/// decrypts to plausible values still fails, because the commitment it produces
/// will not be the one the chain recorded.
///
/// `deep` opens everything and ignores tags. Slower by a large factor, and the
/// only way to find notes somebody else wrote to you, which carry no tag of
/// yours by design.
function scanTagged(poseidon, keypair, notes, spent = new Set(), opts = {}) {
    const deep = !!opts.deep;
    const mine = [];
    const unmatched = [];

    for (const n of notes) {
        const { tag } = splitNote(n.encryptedNote);
        if (tag) {
            // A TAG THAT DOES NOT MATCH IS NOT A NOTE THAT IS NOT OURS.
            //
            // It used to be dropped here, which was right while only self-written
            // notes carried tags. Now every note carries one and somebody else's
            // is eight random bytes, so dropping a mismatch would throw away
            // exactly the payments this wallet has been sent. It goes to the slow
            // pass instead, the same place untagged notes have always gone.
            if (!tag.equals(tagFor(keypair.tagKey, BigInt(n.commitment)))) {
                if (!deep) unmatched.push(n);
                if (!deep) continue;
            }
        } else if (!deep) {
            unmatched.push(n);
            continue;
        }

        const plain = tryDecryptNote(keypair, n.encryptedNote);
        if (!plain) continue;

        const commitment = commitmentOf(poseidon, {
            amount: plain.amount,
            pubKey: keypair.pubKey,
            blinding: plain.blinding,
            asset: plain.asset,
        });
        if (commitment !== BigInt(n.commitment)) continue;

        const nullifier = poseidon.F.toObject(
            poseidon([keypair.privKey, BigInt(n.leafIndex), commitment])
        );
        mine.push({
            leafIndex: n.leafIndex,
            commitment,
            amount: plain.amount,
            blinding: plain.blinding,
            asset: plain.asset,
            nullifier,
            spent: spent.has(nullifier.toString()),
        });
    }

    return { mine, unmatched };
}

function scanNotes(poseidon, keypair, notes, spent = new Set()) {
    return scanTagged(poseidon, keypair, notes, spent, { deep: true }).mine;
}

function balances(mine) {
    const out = new Map();
    for (const n of mine) {
        if (n.spent) continue;
        const asset = "0x" + n.asset.toString(16).padStart(40, "0");
        out.set(asset, (out.get(asset) || 0n) + n.amount);
    }
    return out;
}

module.exports = {
    scanTagged,
    tagFor,
    splitNote,
    encryptNote,
    tryDecryptNote,
    scanNotes,
    commitmentOf,
    balances,
    packNote,
    unpackNote,
    PLAIN_LEN,
};
