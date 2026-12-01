// SPDX-License-Identifier: BSD-3-Clause
pragma solidity 0.8.28;

interface IPonsFactory {
    struct LaunchedToken {
        address token;
        address curve;
        address deployer;
        address creatorFeeRecipient;
        address pairToken;
        uint256 graduationThreshold;
        uint24 poolFee;
        int24 tickSpacing;
        uint16 creatorTaxBps;
        bool buybackEnabled;
        uint8 phase;
        uint256 sweptQuote;
        uint256 sweptTokens;
        uint256 sweptAt;
        bool exists;
    }

    function getLaunchedToken(address token) external view returns (LaunchedToken memory);
    function transferCreatorFeeRecipient(address token, address newRecipient) external;
    function memeHook() external view returns (address);
}

interface IPonsCurve {
    function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) external payable returns (uint256);
    function sweepFees(uint256 minBuybackTokensOut) external;
}

interface IPonsEscrow {
    function balanceOf(address recipient) external view returns (uint256);
}

interface IERC20Min {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// The parts of Uniswap v4's PoolManager this contract uses.
interface IPoolManagerMin {
    struct PoolKey {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct SwapParams {
        bool zeroForOne;
        int256 amountSpecified;
        uint160 sqrtPriceLimitX96;
    }

    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256 delta);
    function settle() external payable returns (uint256);
    function take(address currency, address to, uint256 amount) external;
}

/**
 * @title SelenFeeRouter
 * @notice The creator fee recipient of $SELEN on Pons. Every trade pays a 4% fee; Pons keeps 0.3% and pays the
 *         creator 3.7% (its 70% of the 1% trade fee, plus the 3% creator tax), in ETH, before and after
 *         graduation. This contract receives all of the creator's 3.7% and splits it, in fixed parts of 37:
 *
 *           holders    7/37 (0.7% of every trade)  kept here, paid to holders pro rata by the keeper
 *           burn       3/37 (0.3% of every trade)  kept here, spent by the keeper buying $SELEN that is burned
 *           marketing 20/37 (2.0% of every trade)  sent to the marketing wallet on every harvest
 *           dev        7/37 (0.7% of every trade)  sent to the dev team wallet on every harvest
 *
 *         The parts are constants. ETH in the holder and burn pools can only leave to holders (distribute) or
 *         into a buy whose tokens go to the dead address (buyback). Nobody, the admin included, can withdraw
 *         them. Anyone may call harvest(). The keeper only triggers buybacks and payouts; it never holds funds.
 */
contract SelenFeeRouter {
    IPonsFactory public constant FACTORY = IPonsFactory(0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e);
    address public constant ESCROW = 0xd3AFEB2a57f70eF218Aa82451c51B2fb0416Ac9e;
    address public constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    uint256 public constant HOLDER_PARTS = 7;
    uint256 public constant BURN_PARTS = 3;
    uint256 public constant MARKETING_PARTS = 20;
    uint256 public constant DEV_PARTS = 7;
    uint256 public constant TOTAL_PARTS = 37;

    /// the most one buyback may spend, so a mistake or a stolen keeper key cannot dump the pool in one trade
    uint256 public constant MAX_BUYBACK = 1 ether;
    /// moving the Pons fee role away is announced this long before it can happen
    uint256 public constant FEE_ROLE_DELAY = 7 days;
    /// gas forwarded with each holder payout; a wallet that needs more is skipped and its share stays in the pool
    uint256 private constant PAYOUT_GAS = 30_000;
    uint160 private constant MIN_SQRT_PRICE_PLUS_ONE = 4295128740;

    address public admin;
    address public pendingAdmin;
    address public keeper;
    address public marketing;
    address public dev;

    /// the token this contract serves, bound once after launch
    address public token;
    address public curve;
    address public hook;

    /// ETH waiting for holders, and for buybacks
    uint256 public holderPool;
    uint256 public burnPool;
    /// marketing or dev payouts that could not be pushed, claimable by that wallet
    mapping(address => uint256) public owed;
    uint256 public owedTotal;

    /// wallets that never take part in holder payouts (besides the built-in ones: pool, curve, hook, team...)
    mapping(address => bool) public excluded;

    /// running totals, all in wei except totalBurned (token units)
    uint256 public totalIn;
    uint256 public totalToHolders;
    uint256 public totalToMarketing;
    uint256 public totalToDev;
    uint256 public totalBurnSpent;
    uint256 public totalBurned;
    uint256 public rounds;
    uint256 public burns;

    address public feeRoleTo;
    uint256 public feeRoleAt;

    bool private locked;

    event TokenBound(address indexed token, address indexed curve, address hook, uint16 creatorTaxBps);
    event Harvested(uint256 amount, uint256 toHolders, uint256 toBurn, uint256 toMarketing, uint256 toDev);
    event Burned(uint256 indexed n, uint256 ethIn, uint256 tokensBurned, bool onCurve);
    event HolderPaid(uint256 indexed round, address indexed holder, uint256 amount, uint256 balance);
    event Distributed(uint256 indexed round, uint256 holders, uint256 paid, uint256 eligibleBalance, uint256 minBalance);
    event Owed(address indexed wallet, uint256 amount);
    event OwedClaimed(address indexed wallet, uint256 amount);
    event KeeperChanged(address indexed keeper);
    event MarketingChanged(address indexed marketing);
    event DevChanged(address indexed dev);
    event ExcludedChanged(address indexed account, bool excluded);
    event AdminProposed(address indexed admin);
    event AdminChanged(address indexed admin);
    event FeeRoleProposed(address indexed to, uint256 at);
    event FeeRoleCancelled();
    event FeeRoleTransferred(address indexed to);
    event StrayBurned(uint256 amount);
    event Recovered(address indexed asset, address indexed to, uint256 amount);

    error NotAdmin();
    error NotKeeper();
    error ZeroAddress();
    error AlreadyBound();
    error NotBound();
    error NotOurToken();
    error BuybacksOn();
    error NotEthPair();
    error Reentrant();
    error ClaimFailed();
    error BadAmount();
    error Slippage(uint256 got, uint256 minimum);
    error NotSorted();
    error NobodyEligible();
    error NotPoolManager();
    error TooEarly();
    error NoProposal();
    error NothingOwed();
    error SendFailed();
    error NotRecoverable();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier onlyKeeper() {
        if (msg.sender != keeper) revert NotKeeper();
        _;
    }

    modifier nonReentrant() {
        if (locked) revert Reentrant();
        locked = true;
        _;
        locked = false;
    }

    constructor(address marketing_, address dev_, address keeper_) {
        if (marketing_ == address(0) || dev_ == address(0) || keeper_ == address(0)) revert ZeroAddress();
        admin = msg.sender;
        marketing = marketing_;
        dev = dev_;
        keeper = keeper_;
        emit AdminChanged(msg.sender);
        emit MarketingChanged(marketing_);
        emit DevChanged(dev_);
        emit KeeperChanged(keeper_);
    }

    /// The escrow pays claims here. Any ETH that arrives is split at the next harvest.
    receive() external payable {}

    /// Bind the token once it exists. Pons must already name this contract as its creator fee recipient,
    /// with Pons' own buyback off (so this contract can sweep the curve) and an ETH pair.
    function bindToken(address token_) external onlyAdmin {
        if (token != address(0)) revert AlreadyBound();
        IPonsFactory.LaunchedToken memory rec = FACTORY.getLaunchedToken(token_);
        if (!rec.exists || rec.creatorFeeRecipient != address(this)) revert NotOurToken();
        if (rec.buybackEnabled) revert BuybacksOn();
        if (rec.pairToken != address(0)) revert NotEthPair();
        token = token_;
        curve = rec.curve;
        hook = FACTORY.memeHook();
        emit TokenBound(token_, rec.curve, hook, rec.creatorTaxBps);
    }

    /* ---------------- money in ---------------- */

    /**
     * @notice Sweep the curve's fees into the Pons escrow (before graduation), claim the escrow, and split
     *         everything new by the fixed parts. Anyone may call it.
     */
    function harvest() public nonReentrant returns (uint256 fresh) {
        if (token == address(0)) revert NotBound();
        if (FACTORY.getLaunchedToken(token).phase == 0) {
            try IPonsCurve(curve).sweepFees(0) {} catch {}
        }
        if (IPonsEscrow(ESCROW).balanceOf(address(this)) != 0) {
            (bool ok,) = ESCROW.call(abi.encodeWithSignature("claim()"));
            if (!ok) revert ClaimFailed();
        }
        fresh = address(this).balance - holderPool - burnPool - owedTotal;
        if (fresh == 0) return 0;

        uint256 toHolders = (fresh * HOLDER_PARTS) / TOTAL_PARTS;
        uint256 toBurn = (fresh * BURN_PARTS) / TOTAL_PARTS;
        uint256 toDev = (fresh * DEV_PARTS) / TOTAL_PARTS;
        uint256 toMarketing = fresh - toHolders - toBurn - toDev;

        holderPool += toHolders;
        burnPool += toBurn;
        totalIn += fresh;
        totalToMarketing += toMarketing;
        totalToDev += toDev;
        emit Harvested(fresh, toHolders, toBurn, toMarketing, toDev);

        _push(marketing, toMarketing);
        _push(dev, toDev);
    }

    /* ---------------- buyback and burn ---------------- */

    /**
     * @notice Spend `amount` of the burn pool buying $SELEN and send every token bought to the dead address:
     *         on the Pons curve before graduation, in the Uniswap v4 pool after it.
     */
    function buyback(uint256 amount, uint256 minTokensOut) external onlyKeeper nonReentrant returns (uint256 burned) {
        if (token == address(0)) revert NotBound();
        if (amount == 0 || amount > burnPool || amount > MAX_BUYBACK) revert BadAmount();
        burnPool -= amount;

        IPonsFactory.LaunchedToken memory rec = FACTORY.getLaunchedToken(token);
        uint256 before = IERC20Min(token).balanceOf(DEAD);
        bool onCurve = rec.phase == 0;
        if (onCurve) {
            IPonsCurve(curve).buy{value: amount}(amount, minTokensOut, DEAD);
        } else {
            IPoolManagerMin(POOL_MANAGER).unlock(abi.encode(amount, rec.poolFee, rec.tickSpacing));
        }
        burned = IERC20Min(token).balanceOf(DEAD) - before;
        if (burned < minTokensOut || burned == 0) revert Slippage(burned, minTokensOut);

        totalBurnSpent += amount;
        totalBurned += burned;
        emit Burned(++burns, amount, burned, onCurve);
    }

    /// Uniswap v4 calls back here inside unlock(): swap ETH for the token, pay the ETH, send the tokens to DEAD.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != POOL_MANAGER) revert NotPoolManager();
        (uint256 amount, uint24 fee, int24 tickSpacing) = abi.decode(data, (uint256, uint24, int24));
        IPoolManagerMin.PoolKey memory key = IPoolManagerMin.PoolKey(address(0), token, fee, tickSpacing, hook);
        int256 delta = IPoolManagerMin(POOL_MANAGER).swap(
            key, IPoolManagerMin.SwapParams(true, -int256(amount), MIN_SQRT_PRICE_PLUS_ONE), ""
        );
        int128 ethDelta = int128(delta >> 128);
        int128 tokenDelta = int128(delta);
        if (ethDelta >= 0 || tokenDelta <= 0) revert BadAmount();
        IPoolManagerMin(POOL_MANAGER).settle{value: uint256(uint128(-ethDelta))}();
        IPoolManagerMin(POOL_MANAGER).take(token, DEAD, uint256(uint128(tokenDelta)));
        return "";
    }

    /* ---------------- holders ---------------- */

    /**
     * @notice Pay `budget` from the holder pool to `holders`, pro rata to the $SELEN each holds right now.
     *         The list must be sorted ascending (no duplicates). A holder below `minBalance`, an excluded
     *         wallet, or one that refuses ETH gets nothing, and its share stays in the pool.
     */
    function distribute(address[] calldata holders, uint256 minBalance, uint256 budget)
        external
        onlyKeeper
        nonReentrant
        returns (uint256 paid, uint256 count)
    {
        if (token == address(0)) revert NotBound();
        if (budget == 0 || budget > holderPool || minBalance == 0) revert BadAmount();

        uint256[] memory bals = new uint256[](holders.length);
        uint256 sum;
        address prev;
        for (uint256 i; i < holders.length; ++i) {
            address a = holders[i];
            if (a <= prev) revert NotSorted();
            prev = a;
            if (isExcluded(a)) continue;
            uint256 b = IERC20Min(token).balanceOf(a);
            if (b < minBalance) continue;
            bals[i] = b;
            sum += b;
        }
        if (sum == 0) revert NobodyEligible();

        uint256 round = ++rounds;
        for (uint256 i; i < holders.length; ++i) {
            if (bals[i] == 0) continue;
            uint256 amount = (budget * bals[i]) / sum;
            if (amount == 0) continue;
            (bool ok,) = holders[i].call{value: amount, gas: PAYOUT_GAS}("");
            if (ok) {
                paid += amount;
                ++count;
                emit HolderPaid(round, holders[i], amount, bals[i]);
            }
        }
        holderPool -= paid;
        totalToHolders += paid;
        emit Distributed(round, count, paid, sum, minBalance);
    }

    /// Never paid: the burn address, markets and Pons contracts, this contract, the team and keeper wallets,
    /// and anything the admin excluded (every change is an event).
    function isExcluded(address a) public view returns (bool) {
        return a == address(0) || a == DEAD || a == address(this) || a == token || a == curve || a == hook
            || a == POOL_MANAGER || a == ESCROW || a == marketing || a == dev || a == keeper || a == admin || excluded[a];
    }

    /* ---------------- team wallets ---------------- */

    /// A marketing or dev payout that could not be pushed waits here for that wallet.
    function claimOwed() external nonReentrant {
        uint256 amount = owed[msg.sender];
        if (amount == 0) revert NothingOwed();
        owed[msg.sender] = 0;
        owedTotal -= amount;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert SendFailed();
        emit OwedClaimed(msg.sender, amount);
    }

    /* ---------------- tokens sent here ---------------- */

    /// Any $SELEN this contract ends up holding is burned. Anyone may call it.
    function burnStray() external nonReentrant {
        if (token == address(0)) revert NotBound();
        uint256 amount = IERC20Min(token).balanceOf(address(this));
        if (amount == 0) revert BadAmount();
        _transfer(token, DEAD, amount);
        totalBurned += amount;
        emit StrayBurned(amount);
    }

    /// Return another ERC20 sent here by mistake. ETH and $SELEN are never recoverable.
    function recover(address asset, address to) external onlyAdmin {
        if (to == address(0)) revert ZeroAddress();
        if (asset == address(0) || asset == token) revert NotRecoverable();
        uint256 amount = IERC20Min(asset).balanceOf(address(this));
        _transfer(asset, to, amount);
        emit Recovered(asset, to, amount);
    }

    /* ---------------- admin ---------------- */

    function setKeeper(address keeper_) external onlyAdmin {
        if (keeper_ == address(0)) revert ZeroAddress();
        keeper = keeper_;
        emit KeeperChanged(keeper_);
    }

    function setMarketing(address marketing_) external onlyAdmin {
        if (marketing_ == address(0)) revert ZeroAddress();
        marketing = marketing_;
        emit MarketingChanged(marketing_);
    }

    function setDev(address dev_) external onlyAdmin {
        if (dev_ == address(0)) revert ZeroAddress();
        dev = dev_;
        emit DevChanged(dev_);
    }

    function setExcluded(address account, bool on) external onlyAdmin {
        excluded[account] = on;
        emit ExcludedChanged(account, on);
    }

    function proposeAdmin(address admin_) external onlyAdmin {
        pendingAdmin = admin_;
        emit AdminProposed(admin_);
    }

    function acceptAdmin() external {
        if (msg.sender != pendingAdmin) revert NotAdmin();
        admin = msg.sender;
        pendingAdmin = address(0);
        emit AdminChanged(msg.sender);
    }

    /// Announce moving the Pons fee role (future fees) to another address. It can happen 7 days later at the
    /// earliest; what is already in the holder and burn pools stays here and keeps its rules.
    function proposeFeeRole(address to) external onlyAdmin {
        if (to == address(0)) revert ZeroAddress();
        feeRoleTo = to;
        feeRoleAt = block.timestamp + FEE_ROLE_DELAY;
        emit FeeRoleProposed(to, feeRoleAt);
    }

    function cancelFeeRole() external onlyAdmin {
        if (feeRoleTo == address(0)) revert NoProposal();
        feeRoleTo = address(0);
        feeRoleAt = 0;
        emit FeeRoleCancelled();
    }

    function executeFeeRole() external onlyAdmin {
        address to = feeRoleTo;
        if (to == address(0)) revert NoProposal();
        if (block.timestamp < feeRoleAt) revert TooEarly();
        feeRoleTo = address(0);
        feeRoleAt = 0;
        FACTORY.transferCreatorFeeRecipient(token, to);
        emit FeeRoleTransferred(to);
    }

    /* ---------------- internals ---------------- */

    function _push(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount, gas: PAYOUT_GAS}("");
        if (!ok) {
            owed[to] += amount;
            owedTotal += amount;
            emit Owed(to, amount);
        }
    }

    function _transfer(address asset, address to, uint256 amount) private {
        (bool ok, bytes memory r) = asset.call(abi.encodeWithSelector(IERC20Min.transfer.selector, to, amount));
        if (!ok || (r.length != 0 && !abi.decode(r, (bool)))) revert SendFailed();
    }
}
