// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title MockMLDSAVerifier
 * @notice Test double with the exact ZKNOX ISigVerifier shape (a `view`
 *         function, so the escrow reaches it by STATICCALL just like the real
 *         verifier). `accept` toggles pass/fail. `expectedMessage`, when set,
 *         lets a test assert the escrow passed the correct 32-byte payout
 *         message: a mismatch returns failure. The success return value is this
 *         function's own selector, exactly what the real verifier returns, so
 *         the escrow's selector check is exercised for real.
 */
contract MockMLDSAVerifier {
    bool public accept;
    bytes32 public expectedMessage;

    constructor(bool accept_) {
        accept = accept_;
    }

    function setAccept(bool accept_) external {
        accept = accept_;
    }

    function setExpectedMessage(bytes32 m) external {
        expectedMessage = m;
    }

    function verify(bytes calldata, bytes32 m, bytes calldata)
        external
        view
        returns (bytes4)
    {
        if (expectedMessage != bytes32(0) && m != expectedMessage) return 0xFFFFFFFF;
        if (!accept) return 0xFFFFFFFF;
        return this.verify.selector;
    }
}
