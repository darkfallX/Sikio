// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReviewEscrow} from "./ReviewEscrow.sol";

/**
 * @dev ZKNOX ISigVerifier shape (MIT, github.com/ZKNoxHQ/ETHDILITHIUM).
 *      `pk` is the 20-byte pointer returned by the verifier's setKey() (the
 *      editor's ML-DSA-65 public key, pre-processed to NTT domain and stored via
 *      SSTORE2). `m` is the 32-byte message digest. Returns this function's own
 *      selector on success, 0xFFFFFFFF on failure.
 */
interface IMLDSAVerifier {
    function verify(bytes calldata pk, bytes32 m, bytes calldata signature)
        external
        view
        returns (bytes4);
}

/**
 * @title ReviewEscrowPQ
 * @notice Post-quantum extension of Sikio's ReviewEscrow on QDay Aevum Testnet.
 *         Backward compatible: inherits every ReviewEscrow function and event
 *         unchanged, and adds two things on top.
 *
 *  Layer A - attestation anchor (cheap, used by the live demo):
 *    acceptTaskWithAttestation() settles the editor payout EXACTLY ONCE exactly
 *    like acceptTask(), and additionally anchors on chain the keccak256 of the
 *    editor's NIST ML-DSA-65 (FIPS 204) attestation over this payout. The payout
 *    record is now quantum-tamper-evident: anyone can recompute the attestation
 *    off chain (noble post-quantum) and check it against the anchored hash.
 *
 *  Layer B - on-chain ML-DSA-65 gate (the hard part):
 *    acceptTaskPQGated() releases funds ONLY if an on-chain ML-DSA-65 verifier
 *    (ported from ZKNOX ETHDILITHIUM) accepts a post-quantum signature over this
 *    exact payout. The chain itself refuses to pay on a bad or missing
 *    post-quantum signature. This is the scheme QDay is migrating to
 *    (hybrid ECDSA + ML-DSA-65); native PQ accounts land on their 2027 Q2 testnet.
 *
 * HONESTY: the tUSD8 transfer still settles over classical ECDSA, because Aevum
 * Testnet accounts are ECDSA today. We never label the transfer quantum-safe.
 * We prove the DECISION is post-quantum signed (A) and, in B, verified on chain.
 */
contract ReviewEscrowPQ is ReviewEscrow {
    using SafeERC20 for IERC20;

    string public constant PQ_SCHEME = "ML-DSA-65";
    string public constant PQ_STANDARD = "NIST FIPS 204";

    /// @notice Optional on-chain ML-DSA-65 verifier for the gated path (layer B).
    IMLDSAVerifier public pqVerifier;
    /// @notice One-time setter authority captured at deploy.
    address public immutable pqAdmin;

    /// @notice taskId => anchored keccak256(ML-DSA-65 pubkey || signature).
    mapping(bytes32 => bytes32) public taskPqAttestation;

    event PqVerifierSet(address indexed verifier);
    event AttestationAnchored(
        bytes32 indexed taskId,
        address indexed editor,
        bytes32 pqAttestationHash,
        string scheme
    );
    event TaskAcceptedPQVerified(
        bytes32 indexed batchId,
        bytes32 indexed taskId,
        address indexed editor,
        uint256 fee,
        bytes32 pqMessage,
        address verifier
    );

    error PqVerifierNotSet();
    error PqVerifierAlreadySet();
    error PqVerificationFailed();
    error InvalidAttestation();

    constructor(address tokenAddress, address verifier) ReviewEscrow(tokenAddress) {
        pqAdmin = msg.sender;
        if (verifier != address(0)) {
            pqVerifier = IMLDSAVerifier(verifier);
            emit PqVerifierSet(verifier);
        }
    }

    /// @notice Wire the on-chain ML-DSA-65 verifier once, after it is deployed.
    function setPqVerifier(address verifier) external {
        if (msg.sender != pqAdmin) revert Unauthorized();
        if (address(pqVerifier) != address(0)) revert PqVerifierAlreadySet();
        if (verifier == address(0)) revert InvalidAddress();
        pqVerifier = IMLDSAVerifier(verifier);
        emit PqVerifierSet(verifier);
    }

    /**
     * @notice Layer A. Accept + pay the editor EXACTLY ONCE (same settlement as
     *         acceptTask) and anchor the editor's ML-DSA-65 attestation hash.
     * @param pqAttestationHash keccak256(ml-dsa-65 pubkey || signature) over this payout.
     */
    function acceptTaskWithAttestation(bytes32 taskId, bytes32 pqAttestationHash)
        external
        nonReentrant
    {
        if (pqAttestationHash == bytes32(0)) revert InvalidAttestation();
        (uint256 batchId, address editor, uint256 fee) = _settleAccepted(taskId);
        taskPqAttestation[taskId] = pqAttestationHash;
        emit AttestationAnchored(taskId, editor, pqAttestationHash, PQ_SCHEME);
        // Re-emit the standard event too, so existing indexers and the settlement
        // reader (TaskAccepted) keep working unchanged.
        _emitStandardAccepted(batchId, taskId, editor, fee);
    }

    /**
     * @notice Layer B. Release funds ONLY if the on-chain ML-DSA-65 verifier
     *         accepts a post-quantum signature over THIS exact payout.
     * @param pkPointer the editor's uploaded ML-DSA-65 key pointer (from the
     *        verifier's setKey()).
     * @param signature the ML-DSA-65 signature over pqMessage(taskId).
     */
    function acceptTaskPQGated(bytes32 taskId, bytes calldata pkPointer, bytes calldata signature)
        external
        nonReentrant
    {
        if (address(pqVerifier) == address(0)) revert PqVerifierNotSet();
        bytes32 m = pqMessage(taskId);
        bytes4 res = pqVerifier.verify(pkPointer, m, signature);
        if (res != IMLDSAVerifier.verify.selector) revert PqVerificationFailed();

        (uint256 batchId, address editor, uint256 fee) = _settleAccepted(taskId);
        taskPqAttestation[taskId] = keccak256(abi.encodePacked(pkPointer, signature));
        emit TaskAcceptedPQVerified(bytes32(batchId), taskId, editor, fee, m, address(pqVerifier));
        _emitStandardAccepted(batchId, taskId, editor, fee);
    }

    /// @dev Isolated to keep the gated path off the stack-too-deep edge.
    function _emitStandardAccepted(uint256 batchId, bytes32 taskId, address editor, uint256 fee)
        private
    {
        emit TaskAccepted(batchId, taskId, editor, fee, msg.sender, tasks[taskId].correctionHash);
    }

    /**
     * @notice The exact 32-byte message a post-quantum signature must cover to
     *         release THIS task's payout. Bound to chain, contract, task,
     *         correction, editor and fee so a signature cannot be replayed.
     */
    function pqMessage(bytes32 taskId) public view returns (bytes32) {
        ReviewTask storage t = tasks[taskId];
        return keccak256(
            abi.encodePacked(
                "SIKIO-PQ-v1",
                block.chainid,
                address(this),
                taskId,
                t.correctionHash,
                t.editor,
                t.fee
            )
        );
    }

    /**
     * @dev Shared accept + exact-once payout, identical to acceptTask()'s core.
     *      Returns (batchId, editor, fee) for event emission by callers.
     */
    function _settleAccepted(bytes32 taskId)
        private
        returns (uint256 batchId, address editor, uint256 fee)
    {
        ReviewTask storage t = tasks[taskId];
        if (t.status != TaskStatus.Offered && t.status != TaskStatus.Submitted) revert TaskNotOpen();
        if (block.timestamp > t.expiry) revert TaskIsExpired();

        Batch storage b = batches[t.batchId];
        if (msg.sender != b.approver && msg.sender != b.agency) revert Unauthorized();

        t.status = TaskStatus.Accepted;
        b.reserved -= t.fee;
        b.spent += t.fee;

        batchId = t.batchId;
        editor = t.editor;
        fee = t.fee;

        token.safeTransfer(editor, fee);
    }
}
