// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";

/// @notice Decodes a signed EIP-1559 transaction from its raw bytes (`eth_getRawTransactionByHash`). No cheatcode
///         decodes a receipt or a transaction, so the live-record tests (P2-02, P2-03) prove each transaction from its
///         signed bytes: they hash to the recorded hash and recover to the sender. Moved from `P202Live.t.sol`
///         unchanged (P2-03); `_decode1559Full` adds the gas limit and the value.
abstract contract SignedTxDecoder is Test {
    /// @dev The raw signed transaction `hash` as the node holds it.
    function _rawTx(bytes32 hash) internal returns (bytes memory raw) {
        raw = vm.rpc("eth_getRawTransactionByHash", string.concat("[\"", vm.toString(hash), "\"]"));
    }

    function _decode1559(bytes memory raw)
        internal
        pure
        returns (address from, uint256 nonce, address to, bytes memory data)
    {
        (from, nonce, to, data,,) = _decode1559Full(raw);
    }

    /// @dev Like `_decode1559`, also returning the gas limit and the value.
    function _decode1559Full(bytes memory raw)
        internal
        pure
        returns (address from, uint256 nonce, address to, bytes memory data, uint256 gasLimit, uint256 value)
    {
        require(raw.length != 0 && raw[0] == 0x02, "not a type 2 transaction");
        (uint256 at, uint256 len,) = _item(raw, 1);
        uint256 end = at + len;
        uint256 first = at;
        bytes[] memory field = new bytes[](12);
        uint256 signed; // where the ninth field (the access list) ends
        for (uint256 i; i < 12; i++) {
            (uint256 p, uint256 n, uint256 next) = _item(raw, at);
            field[i] = _slice(raw, p, n);
            at = next;
            if (i == 8) signed = at;
        }
        require(at == end, "trailing bytes");

        nonce = _number(field[1]);
        gasLimit = _number(field[4]);
        to = field[5].length == 0 ? address(0) : address(uint160(_number(field[5])));
        value = _number(field[6]);
        data = field[7];

        bytes memory body = _slice(raw, first, signed - first);
        bytes32 sighash = keccak256(abi.encodePacked(bytes1(0x02), _listHeader(body.length), body));
        from =
            ecrecover(sighash, uint8(27 + _number(field[9])), bytes32(_number(field[10])), bytes32(_number(field[11])));
    }

    /// @dev The RLP item at `at`: where its payload starts, its length, and where the next item starts.
    function _item(bytes memory b, uint256 at) internal pure returns (uint256 start, uint256 len, uint256 next) {
        uint256 x = uint8(b[at]);
        if (x < 0x80) return (at, 1, at + 1);
        uint256 base = x < 0xc0 ? 0x80 : 0xc0;
        if (x - base <= 55) {
            (start, len) = (at + 1, x - base);
        } else {
            uint256 size = x - base - 55;
            for (uint256 i; i < size; i++) {
                len = (len << 8) | uint8(b[at + 1 + i]);
            }
            start = at + 1 + size;
        }
        next = start + len;
    }

    function _listHeader(uint256 len) internal pure returns (bytes memory) {
        if (len <= 55) return abi.encodePacked(uint8(0xc0 + len));
        uint256 size;
        for (uint256 n = len; n != 0; n >>= 8) {
            size++;
        }
        bytes memory out = new bytes(1 + size);
        out[0] = bytes1(uint8(0xf7 + size));
        for (uint256 i; i < size; i++) {
            out[size - i] = bytes1(uint8(len >> (8 * i)));
        }
        return out;
    }

    function _number(bytes memory b) internal pure returns (uint256 n) {
        for (uint256 i; i < b.length; i++) {
            n = (n << 8) | uint8(b[i]);
        }
    }

    function _slice(bytes memory b, uint256 from, uint256 len) internal pure returns (bytes memory out) {
        out = new bytes(len);
        for (uint256 i; i < len; i++) {
            out[i] = b[from + i];
        }
    }
}
