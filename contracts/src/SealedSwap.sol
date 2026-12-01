// SPDX-License-Identifier: BSD-3-Clause
pragma solidity 0.8.28;

interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

/// @title SELEN Private Swap, Robinhood Chain
/// @notice An order sits here as ETH plus a seal (a hash). What it buys, the minimum it accepts and where the tokens
/// go are only revealed when the relayer fills it, in the same transaction as the swap, so nobody can read the order
/// while it waits. The ETH can only go two ways: into the swap the seal describes, paid to the sealed payout address
/// with at least the sealed minimum, or back to the person who placed it. The relayer cannot change any of that; it
/// can only choose not to fill, and then the owner takes the ETH back at any time.
contract SealedSwap {
    struct Order {
        address owner;
        uint96 amount; //   wei of ETH held for this order
        uint64 expiry; //   after this anyone may send the ETH back to the owner
        bool done; //       filled or refunded
        bytes32 seal; //    keccak256(abi.encode(owner, tokenOut, fee, minOut, payout, salt))
    }

    ISwapRouter02 public immutable router;
    address public immutable weth;
    address public owner;
    address public pendingOwner;
    address public relayer;
    uint256 public cap; //  most ETH per order while the contract is unaudited
    bool public paused; //  stops new orders only; fills and refunds keep working
    uint256 public count;
    mapping(uint256 => Order) public orders;
    uint256 private _entered = 1;

    event Placed(uint256 indexed id, address indexed owner, uint256 amount, bytes32 seal, uint64 expiry);
    event Filled(uint256 indexed id, address indexed tokenOut, uint256 amountOut);
    event Refunded(uint256 indexed id, address indexed to, uint256 amount);
    event Settings(address relayer, uint256 cap, bool paused);
    event OwnerChanged(address indexed owner);

    error NotOwner();
    error NotRelayer();
    error Paused();
    error BadAmount();
    error BadExpiry();
    error Closed();
    error Expired();
    error BadSeal();
    error SendFailed();
    error Reentry();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_entered != 1) revert Reentry();
        _entered = 2;
        _;
        _entered = 1;
    }

    constructor(address router_, address weth_, address relayer_, uint256 cap_) {
        router = ISwapRouter02(router_);
        weth = weth_;
        owner = msg.sender;
        relayer = relayer_;
        cap = cap_;
        emit Settings(relayer_, cap_, false);
        emit OwnerChanged(msg.sender);
    }

    /// @notice Hold msg.value for a sealed order. `expiry` must be 1 minute to 7 days away.
    function place(bytes32 seal, uint64 expiry) external payable nonReentrant returns (uint256 id) {
        if (paused) revert Paused();
        if (msg.value == 0 || msg.value > cap || msg.value > type(uint96).max) revert BadAmount();
        if (expiry < block.timestamp + 60 || expiry > block.timestamp + 7 days) revert BadExpiry();
        id = ++count;
        orders[id] = Order({owner: msg.sender, amount: uint96(msg.value), expiry: expiry, done: false, seal: seal});
        emit Placed(id, msg.sender, msg.value, seal, expiry);
    }

    /// @notice The seal an order must carry; the app computes the same value off chain.
    function sealOf(address orderOwner, address tokenOut, uint24 fee, uint256 minOut, address payout, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(orderOwner, tokenOut, fee, minOut, payout, salt));
    }

    /// @notice Reveal and fill an order: swap its ETH on Uniswap v3 and pay the sealed payout at least the sealed minimum.
    function fill(uint256 id, address tokenOut, uint24 fee, uint256 minOut, address payout, bytes32 salt) external nonReentrant returns (uint256 amountOut) {
        if (msg.sender != relayer) revert NotRelayer();
        Order storage o = orders[id];
        if (o.done || o.amount == 0) revert Closed();
        if (block.timestamp > o.expiry) revert Expired();
        if (sealOf(o.owner, tokenOut, fee, minOut, payout, salt) != o.seal) revert BadSeal();
        o.done = true;
        amountOut = router.exactInputSingle{value: o.amount}(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: weth,
                tokenOut: tokenOut,
                fee: fee,
                recipient: payout,
                amountIn: o.amount,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: 0
            })
        );
        emit Filled(id, tokenOut, amountOut);
    }

    /// @notice Send an open order's ETH back to its owner: the owner may do it any time, anyone may after expiry.
    function refund(uint256 id) external nonReentrant {
        Order storage o = orders[id];
        if (o.done || o.amount == 0) revert Closed();
        if (msg.sender != o.owner && block.timestamp <= o.expiry) revert NotOwner();
        o.done = true;
        uint256 amount = o.amount;
        (bool ok,) = o.owner.call{value: amount}("");
        if (!ok) revert SendFailed();
        emit Refunded(id, o.owner, amount);
    }

    // ----- settings: the owner can change the relayer, the cap and pause new orders; never touch held ETH -----
    function setSettings(address relayer_, uint256 cap_, bool paused_) external onlyOwner {
        relayer = relayer_;
        cap = cap_;
        paused = paused_;
        emit Settings(relayer_, cap_, paused_);
    }

    function transferOwnership(address next) external onlyOwner {
        pendingOwner = next;
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnerChanged(owner);
    }

    /// @dev Only the router refunds unused ETH (it never does for exact-input swaps); plain transfers are refused.
    receive() external payable {
        if (msg.sender != address(router)) revert BadAmount();
    }
}
