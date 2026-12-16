// コールドゲームルールのプリセット定義
// 各エントリ: { inning: N回以降, points: P点差以上 }
const MERCY_RULE_PRESETS = {
    none:         null,
    highSchool:   [{ inning: 5, points: 10 }, { inning: 6, points: 10 }, { inning: 7, points: 7 }, { inning: 8, points: 7 }],
    youth:        [{ inning: 3, points: 10 }, { inning: 5, points: 7 }],
    youthLow:     [{ inning: 3, points: 12 }, { inning: 5, points: 7 }],
    amateur:      [{ inning: 5, points: 10 }, { inning: 7, points: 7 }],
};

class Game {
    constructor(homeTeam, awayTeam, recordingLevel = 'inning', playerDetailLevel = 'basic', recordingMode = 'bench') {
        this.id = null;
        this.homeTeam = homeTeam;
        this.awayTeam = awayTeam;
        this.recordingLevel = recordingLevel; // 'inning', 'batter', 'pitch'
        this.playerDetailLevel = playerDetailLevel; // 'basic', 'standard', 'detailed'
        this.recordingMode = recordingMode; // 'bench', 'tv'
        this.dhRule = false; // DH制の有無
        this.dhActive = false; // DH制が現在有効かどうか（一度解除したら false のまま）
        this.date = new Date().toISOString();
        this.status = 'active'; // 'active', 'completed', 'suspended'
        this.currentInning = 1;
        this.isTopHalf = true;
        this.homeScore = 0;
        this.awayScore = 0;
        this.outs = 0;
        this.balls = 0;
        this.strikes = 0;
        this.runnersOnBase = {
            first: null,  // { name: string, battingOrder: number, playerId: string } or null
            second: null,
            third: null
        };
        // 塁上の各走者が自責点対象か（false = 非自責、true = 自責）
        this.runnersEarnedStatus = { first: true, second: true, third: true };
        this.runnersResponsiblePitcher = { first: null, second: null, third: null };
        this.currentBatter = null;
        this.currentPitcher = null;
        this.batterContinuesNextInning = false; // 打席継続中にイニングが終了した場合true
        this.innings = [];
        this.players = {
            home: [],
            away: []
        };
        // チーム統計
        this.teamStats = {
            home: { hits: 0, errors: 0 },
            away: { hits: 0, errors: 0 }
        };
        // 投球数カウント（球ごと記録時）
        this.pitchCounts = {
            home: 0,  // ホームチーム投手の総投球数
            away: 0   // アウェイチーム投手の総投球数
        };
        // 公認野球規則対応の追加プロパティ
        this.gameConditions = {
            weather: 'clear',
            fieldCondition: 'dry',
            temperature: null,
            humidity: null,
            windSpeed: null,
            windDirection: null
        };
        this.umpires = {
            home: null,      // 球審
            first: null,     // 一塁審
            second: null,    // 二塁審
            third: null      // 三塁審
        };
        this.gameRules = {
            extraInnings: true,        // 延長戦あり
            regulationInnings: 9,      // 規定回数（設定最終回）
            maxInnings: null,          // 最大イニング数（タイブレークなし延長時の上限、null = 未設定）
            tiebreaker: null,          // null=未設定, true=タイブレークあり, false=タイブレークなし
            tiebreakerRunners: {       // タイブレーク時の各回開始時ランナー配置
                first: false,
                second: true,          // デフォルト: 2塁のみ
                third: false
            },
            minInningsForOfficial: 5,  // 試合成立に必要な完了イニング数（NPB:5、高校野球:7）
            timeLimit: null,           // 時間制限（分）
            mercyRule: null,           // コールドルール: null=なし, または [{inning:N, points:P}, ...] の配列
            dhRule: false,             // DH制
            pitchClock: false,         // ピッチクロック
            challengeSystem: false     // チャレンジシステム
        };
        this.substitutionHistory = [];  // 選手交代履歴
        this.protestInfo = null;         // 抗議情報
        this.suspensionInfo = null;      // 中断情報
        // 手動ゲーム制御フラグ
        this.manualGameControl = {
            noNextInning: false,            // 次のイニングに進まないフラグ
            forceGameEnd: false,            // 強制試合終了フラグ
            callGameReason: '',             // コールドゲーム理由
            timeWarnings: []                // 時刻警告履歴
        };
        // 公認野球規則準拠の追加管理
        this.ruleCompliance = {
            specialSituations: []          // 特殊状況記録
        };
        this.pitchingDecisions = null;     // 勝利投手・敗戦投手・セーブ・ホールド
        this.classification = {
            category: 'uncategorized',
            tags: [],
            memo: ''
        };
        this.youtubeSimulation = {
            enabled: false,
            url: '',
            videoId: '',
            lastTimestamp: 0,
            notes: [],
            operationLogs: [],
            unsupportedPlays: []
        };
    }

    toJSON() {
        return {
            id: this.id,
            homeTeam: this.homeTeam,
            awayTeam: this.awayTeam,
            recordingLevel: this.recordingLevel,
            recordingMode: this.recordingMode,
            playerDetailLevel: this.playerDetailLevel,
            dhRule: this.dhRule,
            dhActive: this.dhActive,
            date: this.date,
            status: this.status,
            currentInning: this.currentInning,
            isTopHalf: this.isTopHalf,
            homeScore: this.homeScore,
            awayScore: this.awayScore,
            outs: this.outs,
            balls: this.balls,
            strikes: this.strikes,
            runnersOnBase: this.runnersOnBase,
            runnersEarnedStatus: this.runnersEarnedStatus,
            runnersResponsiblePitcher: this.runnersResponsiblePitcher,
            currentBatter: this.currentBatter,
            currentPitcher: this.currentPitcher,
            innings: this.innings,
            players: this.players,
            teamStats: this.teamStats,
            pitchCounts: this.pitchCounts,
            gameConditions: this.gameConditions,
            umpires: this.umpires,
            gameRules: this.gameRules,
            substitutionHistory: this.substitutionHistory,
            runnerScoringEvents: this.runnerScoringEvents || [],
            protestInfo: this.protestInfo,
            suspensionInfo: this.suspensionInfo,
            manualGameControl: this.manualGameControl,
            ruleCompliance: this.ruleCompliance,
            pitchingDecisions: this.pitchingDecisions,
            classification: this.classification,
            youtubeSimulation: this.youtubeSimulation,
            recordingCoverage: this.recordingCoverage ?? null
        };
    }

    static fromJSON(data) {
        const game = new Game(data.homeTeam, data.awayTeam, data.recordingLevel, data.playerDetailLevel);
        Object.assign(game, data);
        game.recordingMode = data.recordingMode === 'tv' ? 'tv' : 'bench';
        game.classification = Game.normalizeClassification(game.classification);
        return game;
    }

    static normalizeClassification(classification) {
        const source = classification && typeof classification === 'object' ? classification : {};
        const tags = Array.isArray(source.tags)
            ? source.tags
            : String(source.tags || '')
                .split(',')
                .map(tag => tag.trim())
                .filter(Boolean);
        return {
            category: source.category || 'uncategorized',
            folderName: source.folderName || '',
            tags,
            memo: source.memo || ''
        };
    }
}

class Player {
    constructor(name, team, position = null, battingOrder = null) {
        this.id = null;
        this.name = name;
        this.team = team;
        this.position = position; // 守備位置（「打」「走」「投」「DH」も含む）
        this.battingOrder = battingOrder; // 打順
        this.isActive = true; // 出場中かどうか
        this.isStarter = false; // スターティングメンバーかどうか
        this.isBench = false; // 控え選手かどうか
        this.substitutedBy = null; // 交代選手ID
        this.substitutedAt = null; // 交代時刻
        this.enteredGameAt = null; // 途中出場時刻
        this.isPinchHitter = false; // 代打として起用されたか（「打」表示）
        this.isPinchRunner = false; // 代走として起用されたか（「走」表示）
        this.needsDefensiveSubstitution = false; // 次の守備で強制的に守備交代が必要
        this.stats = {
            atBats: 0,
            hits: 0,
            runs: 0,
            rbis: 0,
            walks: 0,
            strikeouts: 0,
            errors: 0,
            singles: 0,
            doubles: 0,
            triples: 0,
            homeruns: 0,
            sacrificeBunts: 0,
            sacrificeFlies: 0,
            sacrifices: 0,
            hitByPitch: 0,
            doublePlaysBatted: 0,  // 打者として記録された併殺打数（GIDP）
            triplePlaysBatted: 0,  // 打者として記録された三重殺数
            stolenBases: 0,
            caughtStealing: 0,
            fieldingChances: 0,
            fieldingAssists: 0,
            fieldingPutouts: 0,
            // 投手統計
            inningsPitched: 0,        // イニング数（アウト数で記録、3アウト=1イニング）
            strikeoutsPitched: 0,     // 奪三振
            walksAllowed: 0,          // 与四球
            hitByPitchAllowed: 0,     // 与死球
            hitsAllowed: 0,           // 被安打
            runsAllowed: 0,           // 失点
            earnedRuns: 0             // 自責点
        };
        // 詳細レベル用の追加情報
        this.playerInfo = {
            number: null, // 背番号
            birthDate: null,
            height: null,
            weight: null,
            throwingHand: 'right', // 'right', 'left'
            battingHand: 'right', // 'right', 'left', 'switch'
            experience: null,
            notes: ''
        };
        // 簡易登録フラグ
        this.isQuickRegistered = false; // 簡易登録（打順のみ）で作成されたか
        this.needsDetailFill = false; // 詳細情報の追記が必要か
    }

    toJSON() {
        return {
            id: this.id,
            name: this.name,
            team: this.team,
            position: this.position,
            battingOrder: this.battingOrder,
            isActive: this.isActive,
            isStarter: this.isStarter,
            isBench: this.isBench,
            substitutedBy: this.substitutedBy,
            substitutedAt: this.substitutedAt,
            enteredGameAt: this.enteredGameAt,
            isPinchHitter: this.isPinchHitter,
            isPinchRunner: this.isPinchRunner,
            needsDefensiveSubstitution: this.needsDefensiveSubstitution,
            stats: this.stats,
            playerInfo: this.playerInfo,
            isQuickRegistered: this.isQuickRegistered,
            needsDetailFill: this.needsDetailFill
        };
    }

    static fromJSON(data) {
        const player = new Player(data.name, data.team, data.position, data.battingOrder);
        Object.assign(player, data);
        return player;
    }
}

class Inning {
    constructor(gameId, inningNumber, isTopHalf) {
        this.id = null;
        this.gameId = gameId;
        this.inning = inningNumber;
        this.isTopHalf = isTopHalf;
        this.battingTeam = isTopHalf ? 'away' : 'home';
        this.runs = 0;
        this.hits = 0;
        this.errors = 0;
        this.leftOnBase = 0;
        this.atBats = [];
        this.startTime = new Date().toISOString();
        this.endTime = null;
        this.notes = '';
        this.incomplete = false;       // 途中コールド等で未完了のままになった半イニング
        this.incompleteReason = null;  // 未完了の理由（'weather', 'darkness' 等）
        this.pitcherId = null;         // この半イニングを投げた投手のplayerId（後方互換）
        this.pitcherStints = [];       // [{pitcherId, runnersInherited, runsAtEntry, earnedRunsAtEntry}] 投手交代履歴
        this.earnedRuns = 0;           // 自責点（投手記録配分用）
        this.virtualOuts = 0;          // 仮想アウト数（エラーなければアウトになっていた打者の累計）
    }

    toJSON() {
        return {
            id: this.id,
            gameId: this.gameId,
            inning: this.inning,
            isTopHalf: this.isTopHalf,
            battingTeam: this.battingTeam,
            runs: this.runs,
            hits: this.hits,
            errors: this.errors,
            leftOnBase: this.leftOnBase,
            startTime: this.startTime,
            endTime: this.endTime,
            notes: this.notes,
            incomplete: this.incomplete,
            incompleteReason: this.incompleteReason,
            pitcherId: this.pitcherId,
            pitcherStints: this.pitcherStints,
            earnedRuns: this.earnedRuns ?? 0,
            virtualOuts: this.virtualOuts ?? 0,
            unknownOriginRuns: this.unknownOriginRuns ?? 0
        };
    }

    static fromJSON(data) {
        const inning = new Inning(data.gameId, data.inning, data.isTopHalf);
        Object.assign(inning, data);
        return inning;
    }
}

class AtBat {
    constructor(gameId, inningId, playerId, battingOrder) {
        this.id = null;
        this.gameId = gameId;
        this.inningId = inningId;
        this.playerId = playerId;
        this.battingOrder = battingOrder;
        this.result = null; // 'hit', 'out', 'walk', 'strikeout', 'error', etc.
        this.resultDetail = ''; // 詳細（例：「センター前ヒット」）
        this.runs = 0;
        this.rbis = 0;
        this.pitches = [];
        this.finalCount = { balls: 0, strikes: 0 };
        this.startTime = new Date().toISOString();
        this.endTime = null;
        this.runnersBeforePlay = {
            first: null,  // { name: string, battingOrder: number, playerId: string } or null
            second: null,
            third: null
        };
        this.runnersAfterPlay = {
            first: null,
            second: null,
            third: null
        };
        // 故意落球・エラーなど守備側関与プレー用
        this.fielderPlayerId = null;
        // 責任走者追跡用：当打席中のファウルフライ落球回数
        this.foulFlyDroppedCount = 0;
        // 責任走者追跡用：打席途中投手交代情報
        this.midAtBatPitchChange = null; // { previousPitcherId, balls, strikes } | null
        this.pitcherIdAtCompletion = null; // 再集計用: 打席完了時の実投手（四球の責任投手とは限らない）
        // クイック記録モード用フラグ
        this.isQuickRecord = false; // クイック記録で作成されたか
        this.needsDetailFill = false; // 詳細情報の追記が必要か
        this.quickRecordNote = ''; // クイック記録時のメモ
        // 打席前のゲーム状態スナップショット（undo用）
        this.gameStateBefore = {
            outs: 0,
            balls: 0,
            strikes: 0,
            runnersOnBase: { first: null, second: null, third: null },
            battingOrderHome: 1,
            battingOrderAway: 1,
            inningId: null,
            inningNumber: 1,
            isTopHalf: true
        };
    }

    toJSON() {
        return {
            id: this.id,
            gameId: this.gameId,
            inningId: this.inningId,
            playerId: this.playerId,
            battingOrder: this.battingOrder,
            result: this.result,
            resultDetail: this.resultDetail,
            runs: this.runs,
            rbis: this.rbis,
            finalCount: this.finalCount,
            startTime: this.startTime,
            endTime: this.endTime,
            runnersBeforePlay: this.runnersBeforePlay,
            runnersAfterPlay: this.runnersAfterPlay,
            isQuickRecord: this.isQuickRecord,
            needsDetailFill: this.needsDetailFill,
            quickRecordNote: this.quickRecordNote,
            gameStateBefore: this.gameStateBefore,
            fielderPlayerId: this.fielderPlayerId || null,
            foulFlyDroppedCount: this.foulFlyDroppedCount || 0,
            midAtBatPitchChange: this.midAtBatPitchChange || null,
            pitcherIdAtCompletion: this.pitcherIdAtCompletion ?? null,
            outsOnPlay: this.outsOnPlay || null,
            // 打席途中の第3アウトで中断した打席
            ...(this.interrupted ? { interrupted: true } : {})
        };
    }

    static fromJSON(data) {
        const atBat = new AtBat(data.gameId, data.inningId, data.playerId, data.battingOrder);
        Object.assign(atBat, data);
        return atBat;
    }
}

class Pitch {
    constructor(gameId, atBatId, pitchNumber) {
        this.id = null;
        this.gameId = gameId;
        this.atBatId = atBatId;
        this.pitchNumber = pitchNumber;
        this.pitchType = ''; // 'fastball', 'curveball', 'slider', etc.
        this.velocity = null;
        this.location = { x: null, y: null }; // ストライクゾーン座標
        this.result = ''; // 'ball', 'strike', 'foul', 'hit', 'swing_miss'
        this.timestamp = new Date().toISOString();
        this.count = { balls: 0, strikes: 0 };
    }

    toJSON() {
        return {
            id: this.id,
            gameId: this.gameId,
            atBatId: this.atBatId,
            pitchNumber: this.pitchNumber,
            pitchType: this.pitchType,
            velocity: this.velocity,
            location: this.location,
            result: this.result,
            timestamp: this.timestamp,
            count: this.count
        };
    }

    static fromJSON(data) {
        const pitch = new Pitch(data.gameId, data.atBatId, data.pitchNumber);
        Object.assign(pitch, data);
        return pitch;
    }
}

// 野球の基本データと設定
const BASEBALL_CONFIG = {
    POSITIONS: {
        'P': 'ピッチャー',
        'C': 'キャッチャー',
        '1B': 'ファースト',
        '2B': 'セカンド',
        '3B': 'サード',
        'SS': 'ショート',
        'LF': 'レフト',
        'CF': 'センター',
        'RF': 'ライト',
        'DH': '指名打者'
    },

    // 数字コードとの対応（後方互換性用）
    POSITION_NUMBERS: {
        'P': 1, 'C': 2, '1B': 3, '2B': 4, '3B': 5, 'SS': 6,
        'LF': 7, 'CF': 8, 'RF': 9, 'DH': 10
    },

    RECORDING_LEVELS: {
        'inning': '半イニングごと',
        'batter': '打者ごと',
        'pitch': '球ごと'
    },

    PLAYER_DETAIL_LEVELS: {
        'basic': '基本（打順のみ）',
        'standard': '標準（打順・守備位置）',
        'detailed': '詳細（全情報・控え選手含む）'
    },

    AT_BAT_RESULTS: {
        'single': '単打',
        'double': '二塁打',
        'triple': '三塁打',
        'homerun': '本塁打',
        'single_error': '単打+エラー',
        'double_error': '二塁打+エラー',
        'triple_error': '三塁打+エラー',
        'walk': '四球',
        'intentional_walk': '敬遠',
        'hit_by_pitch': '死球',
        'sacrifice_bunt': '犠打',
        'sacrifice_fly': '犠飛',
        'strikeout': '三振',
        'strikeout_swinging': '空振り三振',
        'strikeout_looking': '見逃し三振',
        'strikeout_bunt': 'スリーバント失敗',
        'strikeout_passed_ball': '三振+振り逃げ',
        'groundout': 'ゴロアウト',
        'flyout': 'フライアウト',
        'lineout': 'ライナーアウト',
        'popout': 'ポップアウト',
        'foulout': 'ファウルアウト',
        'ground_double_play': 'ゴロ併殺',
        'fly_double_play': 'フライ併殺',
        'liner_double_play': 'ライナー併殺',
        'ground_triple_play': 'ゴロ三重殺',
        'fly_triple_play': 'フライ三重殺',
        'liner_triple_play': 'ライナー三重殺',
        'fielders_choice': 'フィルダースチョイス',
        'reached_on_error': 'エラー出塁',
        'infield_fly': 'インフィールドフライ',
        'intentional_drop': '故意落球',
        'interference': '打撃妨害',
        'obstruction': '走塁阻害'
    },

    // 階層的な打席結果カテゴリ
    AT_BAT_RESULT_CATEGORIES: {
        'hit': {
            label: 'hit_category',
            children: ['single', 'double', 'triple', 'homerun']
        },
        'out': {
            label: 'out_category',
            children: ['strikeout', 'groundout', 'flyout', 'lineout', 'popout', 'foulout']
        },
        'walk': {
            label: 'walk_category',
            children: ['walk', 'intentional_walk', 'hit_by_pitch']
        },
        'sacrifice': {
            label: 'sacrifice_category',
            children: ['sacrifice_bunt', 'sacrifice_fly']
        },
        'error': {
            label: 'error_category',
            children: ['reached_on_error', 'single_error', 'double_error', 'triple_error']
        },
        'double_play': {
            label: 'double_play_category',
            children: ['ground_double_play', 'fly_double_play', 'liner_double_play']
        },
        'triple_play': {
            label: 'triple_play_category',
            children: ['ground_triple_play', 'fly_triple_play', 'liner_triple_play']
        },
        'special': {
            label: 'special_category',
            children: ['fielders_choice', 'infield_fly', 'intentional_drop', 'interference', 'obstruction', 'strikeout_passed_ball']
        }
    },

    // 走者プレーのカテゴリ (打者の打席結果とは独立)
    RUNNER_PLAY_CATEGORIES: {
        'steal': {
            label: 'steal_category',
            requiresRunner: true,
            options: ['steal_success', 'steal_failure'],
            completesAtBat: false  // 打席継続
        },
        'pickoff': {
            label: 'pickoff_category',
            requiresRunner: true,
            options: ['pickoff_safe', 'pickoff_out'],
            completesAtBat: false  // 打席継続
        },
        'wild_pitch': {
            label: 'wild_pitch_play',
            requiresRunner: true,
            batterUnchanged: true,
            completesAtBat: false  // 打席継続
        },
        'passed_ball': {
            label: 'passed_ball_play',
            requiresRunner: true,
            batterUnchanged: true,
            completesAtBat: false  // 打席継続
        },
        'pickoff_error': {
            label: 'pickoff_error_play',
            requiresRunner: true,
            batterUnchanged: true,
            completesAtBat: false  // 打席継続
        },
        'balk': {
            label: 'balk_play',
            requiresRunner: true,
            batterUnchanged: true,
            completesAtBat: false,  // 打席継続
            allRunnersAdvance: true // 全走者が1塁進塁（強制・任意関係なし）
        }
    },

    // エラータイプ（守備エラー）
    ERROR_TYPES: {
        'fielding_error': {
            label: 'fielding_error',
            batterContinues: false,  // 打席終了
            allowsAdvancement: true  // 進塁あり
        },
        'throwing_error': {
            label: 'throwing_error',
            batterContinues: false,
            allowsAdvancement: true
        },
        'pickoff_throwing_error': {
            label: 'pickoff_throwing_error',
            batterContinues: true,   // 打席継続
            allowsAdvancement: true,
            noBatterRunnerAdvancement: true  // 打者走者の進塁なし
        },
        'foul_fly_drop': {
            label: 'foul_fly_drop',
            batterContinues: true,
            allowsAdvancement: false  // 進塁なし（ファウル扱い）
        },
        'passed_ball_error': {
            label: 'passed_ball_error',
            batterContinues: false,
            allowsAdvancement: true
        },
        'interference_error': {
            label: 'interference_error',
            batterContinues: false,
            allowsAdvancement: true
        }
    },

    // 打球方向（単打・二塁打・三塁打用）
    HIT_DIRECTIONS: {
        'P': { label: 'pos_P', positionCode: 'P' },    // ピッチャー
        'C': { label: 'pos_C', positionCode: 'C' },    // キャッチャー
        '1B': { label: 'pos_1B', positionCode: '1B' }, // ファースト
        '2B': { label: 'pos_2B', positionCode: '2B' }, // セカンド
        '3B': { label: 'pos_3B', positionCode: '3B' }, // サード
        'SS': { label: 'pos_SS', positionCode: 'SS' }, // ショート
        'LF': { label: 'pos_LF', positionCode: 'LF' }, // レフト
        'CF': { label: 'pos_CF', positionCode: 'CF' }, // センター
        'RF': { label: 'pos_RF', positionCode: 'RF' }  // ライト
    },

    // 本塁打方向
    HOMERUN_DIRECTIONS: {
        'left': { label: 'homerun_left' },      // 左越え
        'center': { label: 'homerun_center' },  // 中越え
        'right': { label: 'homerun_right' },    // 右越え
        'running': { label: 'homerun_running' } // ランニング
    },

    // 打席結果の階層構造
    AT_BAT_RESULTS: {
        // 安打
        'hit': {
            label: 'hit',
            completesAtBat: true,  // 打席完結
            children: {
                'single': { label: 'single', requiresDirection: true },
                'double': { label: 'double', requiresDirection: true },
                'triple': { label: 'triple', requiresDirection: true },
                'homerun': { label: 'homerun', requiresDirection: true, isHomerun: true }
            }
        },
        // 凡退
        'out': {
            label: 'out',
            completesAtBat: true,  // 打席完結
            children: {
                'groundout': { label: 'groundout', requiresDirection: true },
                'flyout': { label: 'flyout', requiresDirection: true, requiresFairFoul: true },
                'lineout': { label: 'lineout', requiresDirection: true },
                'strikeout': { label: 'strikeout', hasDetails: true },
                'illegal_batted_ball': { label: 'illegal_batted_ball' } // 反則打球
            }
        },
        // 四球
        'walk': {
            label: 'walk',
            completesAtBat: true,  // 打席完結
            children: {
                'walk': { label: 'walk_normal' },
                'intentional_walk': { label: 'intentional_walk' }
            }
        },
        // 死球
        'hit_by_pitch': {
            label: 'hit_by_pitch',
            completesAtBat: true  // 打席完結
        },
        // 野選出塁
        'fielders_choice': {
            label: 'fielders_choice',
            completesAtBat: true  // 打席完結
        },
        // エラー（打撃妨害、走塁妨害を含む）
        'error': {
            label: 'error_including_interference',
            hasErrorType: true,
            completesAtBat: true  // 打席完結（エラーにより出塁）
        },
        // 守備妨害（攻撃側の妨害）
        'offensive_interference': {
            label: 'offensive_interference',
            hasInterferenceType: true,
            completesAtBat: true  // 打席完結
        },
        // 走塁妨害（守備側の妨害）
        'obstruction': {
            label: 'obstruction',
            requiresObstructionDetails: true,
            completesAtBat: true  // 打席完結
        }
    },

    // エラーの種類
    ERROR_TYPES: {
        // 通常のエラー（既存）
        'throwing_error': { label: 'throwing_error', selectPosition: true },
        'fielding_error': { label: 'fielding_error', selectPosition: true },
        'dropped_ball_error': { label: 'dropped_ball_error', selectPosition: true },
        // 妨害系（新規）
        'catchers_interference': {
            label: 'catchers_interference',
            selectPosition: false,  // キャッチャー固定
            isCatcherOnly: true,
            batterToFirst: true,    // 打者は1塁へ
            allRunnersAdvance: true // 全走者が1塁進塁（強制・任意関係なし）
        },
        'fielders_obstruction': {
            label: 'fielders_obstruction',
            selectPosition: true  // 走塁妨害した野手を選択
        }
    },

    // 三振の詳細
    STRIKEOUT_DETAILS: {
        'looking': { label: 'strikeout_looking' },      // 見逃し
        'swinging': { label: 'strikeout_swinging' },   // 空振り
        'bunt': { label: 'strikeout_bunt' }            // スリーバント失敗
    },

    // 走塁妨害（守備側の妨害）の設定
    OBSTRUCTION_CONFIG: {
        // 妨害された走者に最低1つの進塁権を与える
        minimumAdvancement: 1,
        // エラーを記録
        recordError: true,
        // 打数にカウントしない
        noAtBat: true
    },

    // 守備妨害（攻撃側の妨害）の種類
    OFFENSIVE_INTERFERENCE_TYPES: {
        // 走者の守備妨害（走者アウト）
        'runner_touches_fair_ball': {
            label: 'runner_touches_fair_ball',
            runnerOut: true,           // 妨害した走者がアウト
            batterResult: 'safe',      // 打者は基本的にセーフ
            allowBatterHit: true,      // ヒット性なら安打を記録可能
            requiresRunnerSelection: true
        },
        'runner_interferes_fielder': {
            label: 'runner_interferes_fielder',
            runnerOut: true,
            batterResult: 'safe',
            allowBatterHit: true,      // 記録員判断で安打の可能性
            requiresRunnerSelection: true
        },

        // 打者走者の守備妨害（打者走者アウト）
        'batter_runner_touches_ball': {
            label: 'batter_runner_touches_ball',
            runnerOut: false,
            batterResult: 'out',       // 打者走者がアウト
            allowBatterHit: false,
            requiresRunnerSelection: false
        },
        'batter_runner_interferes': {
            label: 'batter_runner_interferes',
            runnerOut: false,
            batterResult: 'out',
            allowBatterHit: false,
            requiresRunnerSelection: false
        },
        'three_foot_lane_violation': {
            label: 'three_foot_lane_violation',
            runnerOut: false,
            batterResult: 'out',
            allowBatterHit: false,
            requiresRunnerSelection: false
        },

        // 併殺阻止妨害（走者と打者走者の両方アウト）
        'double_play_interference': {
            label: 'double_play_interference',
            runnerOut: true,           // 妨害した走者アウト
            batterResult: 'out',       // 打者走者もアウト
            allowBatterHit: false,
            isDoublePlay: true,
            requiresRunnerSelection: true
        }
    },

    PITCH_TYPES: {
        'fastball': 'ストレート',
        'curveball': 'カーブ',
        'slider': 'スライダー',
        'changeup': 'チェンジアップ',
        'forkball': 'フォーク',
        'sinker': 'シンカー',
        'cutter': 'カッター',
        'knuckle': 'ナックル'
    },

    PITCH_RESULTS: {
        'ball': 'ボール',
        'strike_looking': '見逃しストライク',
        'strike_swinging': '空振りストライク',
        'foul': 'ファウル',
        'hit': '打球',
        'bunt': 'バント',
        'wild_pitch': '暴投',
        'passed_ball': '捕逸'
    },

    BASERUNNING_PLAYS: {
        'steal_success': '盗塁成功',
        'steal_failure': '盗塁死',
        'pickoff_safe': '牽制帰塁',
        'pickoff_out': '牽制死',
        'balk': 'ボーク',
        'runner_interference': '走塁妨害',
        'catcher_interference': '捕手妨害',
        'wild_pitch_advance': 'ワイルドピッチで進塁',
        'passed_ball_advance': 'パスボールで進塁',
        'fielding_error_advance': 'エラーで進塁',
        'delayed_steal': '盗塁（遅延スチール）'
    },

    // 未実装だが重要な公認野球規則
    CRITICAL_MISSING_RULES: {
        // 規則6.01 妨害・阻害・その他の反則行為
        'batter_interference': '打者の妨害',
        'spectator_interference': '観客の妨害',
        'umpire_interference': '審判員の妨害',
        'offensive_interference': '攻撃側の妨害',
        'defensive_obstruction': '守備側の阻害',

        // 規則6.02 投手の反則行為
        'illegal_pitch': '反則投球',
        'quick_pitch': 'クイックピッチ',
        'pitcher_delay': '投球の遅延',

        // 規則6.03 打者の反則行為
        'illegal_bat': '不正バット',
        'batting_out_of_order': '打順間違い',
        'batter_box_violation': 'バッターボックス違反',

        // 規則5.05 アピールプレイ
        'appeal_missed_base': '塁踏み忘れアピール',
        'appeal_leaving_early': '早すぎる離塁アピール',
        'appeal_batting_order': '打順間違いアピール',

        // 規則5.06 特殊な走塁ルール
        'running_lane_violation': '走塁レーン違反',
        'base_running_backwards': '逆走',
        'runner_out_of_baseline': 'ベースライン逸脱',

        // 規則5.07 投球・打撃のタイミング
        'pitch_clock_violation': 'ピッチクロック違反',
        'timeout_rules': 'タイム要求ルール',

        // 規則9.01 公式記録
        'earned_run_calculation': '自責点計算',
        'error_vs_hit_judgment': 'エラーvsヒット判定',
        'wild_pitch_vs_passed_ball': 'ワイルドピッチvs捕逸判定'
    },

    GAME_SITUATIONS: {
        'infield_fly_rule': 'インフィールドフライルール適用',
        'time_play': 'タイムプレイ',
        'appeal_play': 'アピールプレイ',
        'force_play': 'フォースプレイ',
        'tag_play': 'タッグプレイ',
        'suicide_squeeze': 'スクイズ',
        'safety_squeeze': 'セーフティスクイズ',
        'hit_and_run': 'ヒットエンドラン',
        'run_and_hit': 'ランエンドヒット'
    },

    GAME_STATUS: {
        'active': '進行中',
        'suspended': '中断',
        'postponed': '延期',
        'called': 'コールドゲーム',
        'completed': '完了',
        'extra_innings': '延長戦'
    },

    WEATHER_CONDITIONS: {
        'clear': '晴れ',
        'cloudy': '曇り',
        'rain': '雨',
        'drizzle': '小雨',
        'heavy_rain': '大雨',
        'snow': '雪',
        'fog': '霧',
        'wind': '強風'
    },

    FIELD_CONDITIONS: {
        'dry': '乾燥',
        'wet': '湿潤',
        'muddy': 'ぬかるみ',
        'hard': '硬い',
        'soft': '軟らかい'
    }
};
