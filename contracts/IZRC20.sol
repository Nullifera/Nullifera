// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IZRC20 — private token interface from ERC-8086.
/// @notice Transcribed from the ERC-8086 spec (Draft, 2025-11-19, author Rowan @0xRowan).
///         The spec is STILL DRAFT and the interface may change. Re-check before deploying:
///         https://ercs.ethereum.org/ERCS/erc-8086
///
/// One critical difference from ERC-20: there is NO balanceOf(address).
/// Balances are secret; the client scans its own notes and adds them up.
interface IZRC20 {
    /// @notice Deposit into the private pool (creates a new note).
    /// @param proofType selects the proving strategy, so the proof system can
    ///                  change without changing the interface
    /// @param proof     ZK proof
    /// @param encryptedNote the note encrypted for the recipient to open
    function mint(
        uint8 proofType,
        bytes calldata proof,
        bytes calldata encryptedNote
    ) external;

    /// @notice Private transfer: spend old notes, create new ones.
    function transfer(
        uint8 proofType,
        bytes calldata proof,
        bytes[] calldata encryptedNotes
    ) external;

    /// @notice Whether a nullifier has been spent (double-spend protection).
    function nullifiers(bytes32 nullifier) external view returns (bool);

    /// @notice The Merkle root currently in use.
    function activeSubtreeRoot() external view returns (bytes32);

    /// @notice Points at a JSON file describing the cryptography (proof system,
    ///         curve, circuit artifacts, hash function, note encryption, indexer
    ///         and relayer endpoints). This is how an unfamiliar client learns to talk to this token.
    function privacyConfigURI() external view returns (string memory);

    function setPrivacyConfigURI(string calldata uri) external;

    // --- metadata: TUỲ CHỌN theo spec ---
    function name() external view returns (string memory);
    function symbol() external view returns (string memory);
    function decimals() external view returns (uint8);
    function totalSupply() external view returns (uint256);
}
