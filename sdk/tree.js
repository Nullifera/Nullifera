// The Merkle tree, built the same way in five places.
//
// THE SAME TREE EXISTS IN THE CIRCUIT, THE CONTRACT, THE INDEXER AND THE
// BROWSER. One bit of divergence and every proof fails with a reason several
// layers away from the cause, so nothing here may be "improved" on its own.
const { buildPoseidon } = require("circomlibjs");

/// 26 levels, so 2^26 leaves. The contract is deployed with the same number.
const DEFAULT_LEVELS = 26;

class MerkleTree {
    constructor(poseidon, levels = DEFAULT_LEVELS) {
        this.F = poseidon.F;
        this.poseidon = poseidon;
        this.levels = levels;

        // zeros[i] is an empty subtree of height i. Precomputed once, because
        // every path through an unfilled part of the tree needs them and
        // recomputing is the difference between milliseconds and minutes.
        this.zeros = [0n];
        for (let i = 0; i < levels; i++) {
            this.zeros.push(this.H([this.zeros[i], this.zeros[i]]));
        }

        this.layers = Array.from({ length: levels + 1 }, () => []);
        this.indexByCommitment = new Map();
    }

    static async create(levels = DEFAULT_LEVELS) {
        const poseidon = await buildPoseidon();
        return new MerkleTree(poseidon, levels);
    }

    H(arr) {
        return this.F.toObject(this.poseidon(arr));
    }

    _node(level, index) {
        const v = this.layers[level][index];
        return v === undefined ? this.zeros[level] : v;
    }

    insert(leaf) {
        const i = this.layers[0].length;
        this.layers[0].push(leaf);
        this.indexByCommitment.set(leaf.toString(), i);
        this._recomputeFrom(i);
        return i;
    }

    _recomputeFrom(index) {
        let i = index;
        for (let level = 0; level < this.levels; level++) {
            const parent = Math.floor(i / 2);
            this.layers[level + 1][parent] = this.H([
                this._node(level, parent * 2),
                this._node(level, parent * 2 + 1),
            ]);
            i = parent;
        }
    }

    root() {
        return this._node(this.levels, 0);
    }

    get size() {
        return this.layers[0].length;
    }

    /// Insert a batch and rebuild each level ONCE over the range it touched.
    ///
    /// One insert walks all 26 levels. Consecutive leaves share every parent
    /// above them, so inserting a chunk together turns 26 hashes per leaf into
    /// roughly one, which is the difference between a scan that finishes and one
    /// that does not.
    insertMany(leaves) {
        if (!leaves.length) return this.layers[0].length;
        const from = this.layers[0].length;
        for (const leaf of leaves) {
            this.indexByCommitment.set(leaf.toString(), this.layers[0].length);
            this.layers[0].push(leaf);
        }
        const to = this.layers[0].length;

        let lo = from;
        let hi = to - 1;
        for (let level = 0; level < this.levels; level++) {
            const a = Math.floor(lo / 2);
            const b = Math.floor(hi / 2);
            for (let i = a; i <= b; i++) {
                this.layers[level + 1][i] = this.H([
                    this._node(level, i * 2),
                    this._node(level, i * 2 + 1),
                ]);
            }
            lo = a;
            hi = b;
        }
        return to;
    }

    snapshot() {
        return {
            levels: this.levels,
            layers: this.layers.map((l) => l.map((v) => v.toString(16))),
        };
    }

    static fromSnapshot(poseidon, snap) {
        const t = new MerkleTree(poseidon, snap.levels);
        t.layers = snap.layers.map((l) => l.map((v) => BigInt("0x" + v)));
        t.layers[0].forEach((c, i) => t.indexByCommitment.set(c.toString(), i));
        return t;
    }

    path(leafIndex) {
        if (leafIndex < 0 || leafIndex >= this.layers[0].length) {
            throw new Error(`leafIndex ${leafIndex} khong ton tai`);
        }
        const elements = [];
        const indices = [];
        let i = leafIndex;
        for (let level = 0; level < this.levels; level++) {
            const sibling = i % 2 === 0 ? i + 1 : i - 1;
            elements.push(this._node(level, sibling));
            indices.push(i % 2);
            i = Math.floor(i / 2);
        }
        return { elements, indices, leafIndex };
    }

    /// The node at (level, index) AS IT WAS when the tree held `count` leaves.
    ///
    /// Recursive rather than stored: keeping a snapshot per insert would cost
    /// memory proportional to the whole history, and the only thing anybody ever
    /// asks for is one old root and one old path.
    _nodeAt(level, index, count) {
        if (level === 0) return index < count ? this.layers[0][index] : this.zeros[0];
        const span = 2 ** level;
        const start = index * span;
        if (start >= count) return this.zeros[level];               // wholly empty then
        if (start + span <= count) return this._node(level, index);  // wholly filled, unchanged since
        return this.H([
            this._nodeAt(level - 1, index * 2, count),
            this._nodeAt(level - 1, index * 2 + 1, count),
        ]);
    }

    rootAt(count) {
        if (count < 0 || count > this.layers[0].length) {
            throw new Error(`no such history: ${count} leaves of ${this.layers[0].length}`);
        }
        return this._nodeAt(this.levels, 0, count);
    }

    pathAt(leafIndex, count) {
        if (leafIndex < 0 || leafIndex >= count) {
            throw new Error(`leaf ${leafIndex} was not in the tree at ${count} leaves`);
        }
        const elements = [];
        const indices = [];
        let i = leafIndex;
        for (let level = 0; level < this.levels; level++) {
            const sibling = i % 2 === 0 ? i + 1 : i - 1;
            elements.push(this._nodeAt(level, sibling, count));
            indices.push(i % 2);
            i = Math.floor(i / 2);
        }
        return { elements, indices, leafIndex };
    }

    /// A proof against the OLDEST root that already contained this leaf.
    ///
    /// DO NOT USE THIS TO SPEND. It was written as a privacy decision and the
    /// reasoning was backwards. A root is a function of the leaf count alone, and
    /// the root is a public input in plaintext calldata — so proving against the
    /// smallest root containing the leaf publishes `(leafIndex | 1) + 1`, which
    /// names the leaf and its sibling and nobody else. Measured on Base: a
    /// withdrawal carried the root at 120 leaves out of 160, and leaves 118 and
    /// 119 were one deposit from one wallet.
    ///
    /// The newest-root worry it was built on is handled by the contract instead:
    /// it refuses a root younger than BURY_UNDER deposits. A client picks the
    /// newest root that clears that rule, which is shared by every withdrawal
    /// built at the same time.
    ///
    /// Kept because the tests and the burial arithmetic still reference it.
    ///
    /// `(leafIndex | 1) + 1` is the smallest leaf count that includes this leaf
    /// AND its sibling, so the path has a real right-hand neighbour rather than
    /// a zero that would change as soon as one arrived.
    oldestProofFor(leafIndex) {
        const leafCount = (leafIndex | 1) + 1;
        return {
            leafCount,
            root: this.rootAt(leafCount),
            path: this.pathAt(leafIndex, leafCount),
        };
    }

    pathForCommitment(commitment) {
        const i = this.indexByCommitment.get(commitment.toString());
        if (i === undefined) throw new Error("commitment khong co trong cay");
        return this.path(i);
    }

    verifyPath(leaf, { elements, indices }) {
        let node = leaf;
        for (let level = 0; level < this.levels; level++) {
            node = indices[level] === 0
                ? this.H([node, elements[level]])
                : this.H([elements[level], node]);
        }
        return node === this.root();
    }
}

module.exports = { MerkleTree, DEFAULT_LEVELS };
