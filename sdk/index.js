// One entry point, so a consumer can require the package rather than reach into
// src/ file by file. The relayer, the circuits scripts and the indexer all take
// the file-by-file path today; this exists for the browser bundle and for
// anything written after it.
const { buildPoseidon } = require("circomlibjs");
const { MerkleTree, DEFAULT_LEVELS } = require("./tree");
const { Keypair, FIELD, toBytes32, deriveEncSecret, deriveTagKey } = require("./keypair");
const note = require("./note");

module.exports = {
    buildPoseidon,
    MerkleTree,
    DEFAULT_LEVELS,
    Keypair,
    FIELD,
    toBytes32,
    deriveEncSecret,
    deriveTagKey,
    parseAddress: Keypair.parseAddress,
    ...note,
};
