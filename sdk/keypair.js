// Keys for the shielded pool.
//
// THE CONSTANTS BELOW ARE CONSENSUS. Change a domain string and every note
// already in the pool becomes unreadable and unspendable by its owner, because
// the encryption key and the scanning tag are both derived from them.
const crypto = require("crypto");
const nacl = require("tweetnacl");
const { buildPoseidon } = require("circomlibjs");

/// The bn254 scalar field. Every value the circuit touches lives modulo this.
const FIELD =
    21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/// Domain separation, so the two keys derived from one private key can never
/// collide and neither can be used to recover the other.
///
/// THESE TWO STRINGS ARE CONSENSUS, NOT A NAME. They carry the project's
/// original name and they are staying that way: every key in existence is
/// derived through them, so editing a character re-derives every pool address
/// and makes every note already in the pool unreadable to its owner. Rename the
/// project, never these.
const ENC_DOMAIN = "PrivateToken8086/enc/v1";
const TAG_DOMAIN = "PrivateToken8086/tag/v1";

/// A field element as exactly 32 bytes, big endian.
///
/// Fixed width matters: these bytes are hashed, and a variable-length encoding
/// would let two different keys produce the same digest input.
function toBytes32(v) {
    return Buffer.from(v.toString(16).padStart(64, "0"), "hex");
}

/// The x25519 secret used to encrypt notes to this owner.
///
/// SEPARATE FROM THE SPENDING KEY, and derived rather than stored, so a wallet
/// holds one secret and nothing else has to be backed up.
function deriveEncSecret(privKey) {
    return crypto.createHash("sha256").update(ENC_DOMAIN).update(toBytes32(privKey)).digest();
}

/// The key that tags notes a wallet writes to itself.
///
/// SECRET, and it has to stay that way: whoever holds it can pick every note of
/// yours out of the chain. It cannot spend them, that needs privKey, and it is
/// derived under its own domain so handing one out never implies the other.
function deriveTagKey(privKey) {
    return crypto.createHash("sha256").update(TAG_DOMAIN).update(toBytes32(privKey)).digest();
}

class Keypair {
    /// @param poseidon a built circomlibjs poseidon
    /// @param privKey  the one secret a wallet actually holds
    constructor(poseidon, privKey) {
        this.F = poseidon.F;
        this.poseidon = poseidon;
        this.privKey = privKey % FIELD;

        // The public key IS a Poseidon hash of the private key, so the circuit
        // can prove ownership with the same hash it uses everywhere else rather
        // than importing a second curve.
        this.pubKey = this.F.toObject(this.poseidon([this.privKey]));

        const encSecret = deriveEncSecret(this.privKey);
        const kp = nacl.box.keyPair.fromSecretKey(encSecret);
        this.encSecretKey = kp.secretKey;
        this.encPubKey = kp.publicKey; // 32 bytes
        this.tagKey = deriveTagKey(this.privKey);
    }

    static async create(privKey) {
        const poseidon = await buildPoseidon();
        return new Keypair(
            poseidon,
            BigInt(privKey === undefined ? "0x" + crypto.randomBytes(31).toString("hex") : privKey)
        );
    }

    static async fromPoseidon(poseidon, privKey) {
        return new Keypair(poseidon, BigInt(privKey));
    }

    /// The address somebody else needs in order to pay you.
    ///
    /// It carries BOTH keys: the Poseidon public key, which goes inside the
    /// commitment, and the x25519 key the note payload is encrypted to. One
    /// string, so a sender never has to be told there are two.
    address() {
        return (
            "pt1" +
            toBytes32(this.pubKey).toString("hex") +
            Buffer.from(this.encPubKey).toString("hex")
        );
    }

    static parseAddress(addr) {
        // 3 + 64 + 64: the prefix, then the two keys as fixed-width hex. Length
        // is checked rather than parsed loosely, because a truncated address
        // would otherwise decode to a valid-looking key nobody can decrypt for.
        if (!addr.startsWith("pt1") || addr.length !== 131) {
            throw new Error("invalid pool address");
        }
        const body = addr.slice(3);
        return {
            pubKey: BigInt("0x" + body.slice(0, 64)),
            encPubKey: Buffer.from(body.slice(64), "hex"),
        };
    }

    toJSON() {
        return { privKey: this.privKey.toString(), address: this.address() };
    }
}

module.exports = { Keypair, FIELD, toBytes32, deriveEncSecret, deriveTagKey };
