/**
 * Modbus Client 管理模块
 * 负责作为 Modbus Master (主站) 连接外部设备
 * 功能包括：建立连接、周期性轮询数据、写入数据、录制/回放数据
 */
const jsmodbus = require('jsmodbus');
const net = require('net');
const iotdbManager = require('./iotdbManager');
const { valueToRegisters } = require('./modbusUtils');

// 全局状态变量
let client = null;          // Modbus 客户端实例
let socket = null;          // TCP Socket 实例
let io = null;              // Socket.IO 实例 (用于前端通信)
let isConnected = false;    // 连接状态
let isRecording = false;    // 是否正在录制
let isPlaying = false;      // 是否正在回放
let currentScenario = null; // 当前录制场景名
let recordingStartTime = 0; // 录制开始时间戳

// Playback state
let playbackLoop = false;
let playbackSpeed = 1.0;
let playbackTimeout = null;

// Configuration
let pollingRanges = [{ start: 0, count: 100 }]; // Default range

// Cache for registers (raw values)
const registerCache = {
    coils: {},
    discrete: {},
    holding: {},
    input: {}
};

// Modbus 协议单帧操作上限常量
const MAX_READ_REGISTERS = 125;
const MAX_READ_BITS = 2000;
const MAX_WRITE_REGISTERS = 123;
const MAX_WRITE_COILS = 1968;
const ALARM_THRESHOLD = 5000;

// Polling interval
let pollingInterval = null;
let currentPollingInterval = 200;
let isPollingTickRunning = false;

// 报警去重：记录已触发报警的寄存器地址，避免重复报警
const activeAlarms = new Set();

function init(socketIo) {
    io = socketIo;
}

function getStatus() {
    return { isConnected, isRecording, isPlaying, playbackLoop, playbackSpeed };
}

function getState() {
    return {
        status: getStatus(),
        registers: registerCache,
        pollingRanges,
        pollingInterval: currentPollingInterval
    };
}

function getPollingConfig() {
    return {
        ranges: pollingRanges,
        interval: currentPollingInterval
    };
}

function setPollingConfig(ranges, interval) {
    if (ranges) pollingRanges = ranges;
    if (interval !== undefined && interval !== null) {
        const parsed = parseInt(interval);
        if (!isNaN(parsed) && parsed > 0) {
            currentPollingInterval = parsed;
        }
    }

    if (isConnected) {
        startPolling(); // Restart with new settings
    }
}

function setPlaybackSettings(loop, speed) {
    playbackLoop = loop;
    playbackSpeed = speed;
}

/**
 * 建立 Modbus TCP 连接
 * 封装为 Promise 以便使用 await 等待连接完成
 */
function connect(host, port, unitId = 1) {
    return new Promise((resolve, reject) => {
        // 如果已有连接，先关闭旧连接
        if (socket) {
            socket.removeAllListeners();
            socket.destroy();
            socket = null;
            client = null;
            isConnected = false;
            stopPolling();
        }

        console.log(`Attempting to connect to ${host}:${port} (UnitID: ${unitId})...`);

        // 创建原生 TCP Socket
        socket = new net.Socket();

        // 确保 unitId 是数字 (Modbus 从站地址)
        const uid = parseInt(unitId) || 1;

        // 使用 jsmodbus 库包装 socket
        client = new jsmodbus.client.TCP(socket, uid);

        let resolved = false;

        // 监听连接成功事件
        socket.on('connect', () => {
            console.log('Socket connected');
            resolved = true;
            isConnected = true;
            startPolling(); // 连接成功后立即开始轮询
            io.emit('status_change', getStatus());
            resolve();
        });

        // 监听错误事件
        socket.on('error', (err) => {
            console.error('Modbus Connection Error:', err.message);
            if (!resolved) {
                resolved = true;
                reject(err);
            }
            // 连接已建立后的错误只记录日志，不再 reject
        });

        // 监听关闭事件
        socket.on('close', () => {
            console.log('Socket closed');
            isConnected = false;
            stopPolling(); // 断开后停止轮询
            io.emit('status_change', getStatus());
        });

        // 发起连接
        socket.connect({ host, port });
    });
}

function disconnect() {
    stopPolling();
    if (socket) {
        socket.removeAllListeners();
        socket.destroy();
        socket = null;
        client = null;
    }
    isConnected = false;
    io.emit('status_change', getStatus());
}

/**
 * 开始周期性轮询 (Polling)
 * Modbus TCP 是请求-响应模型，必须由主站主动请求数据
 */
function startPolling() {
    // 防止重复启动定时器
    if (pollingInterval) clearInterval(pollingInterval);
    console.log(`Starting polling with interval: ${currentPollingInterval}ms`);

    // 设置定时器（带防重入保护，避免慢响应时请求堆积）
    pollingInterval = setInterval(async () => {
        if (isPollingTickRunning) return;
        // 如果未连接或客户端未就绪，跳过
        if (!isConnected || !client) return;

        isPollingTickRunning = true;
        try {
            // 遍历配置的读取范围
            for (const range of pollingRanges) {
                if (!isConnected || !client) break;

                const type = range.type || 'holding';
                const start = Math.max(0, parseInt(range.start) || 0);
                const rawCount = Math.max(1, parseInt(range.count) || 1);
                let count = 0;
                let values = [];
                let logLabel = '';

                if (type === 'holding') {
                    // Modbus 协议限制单次最多读取 125 个寄存器
                    count = Math.min(rawCount, MAX_READ_REGISTERS);
                    const res = await client.readHoldingRegisters(start, count);
                    values = res.response.body.values;
                    logLabel = 'Holding';
                } else if (type === 'input') {
                    count = Math.min(rawCount, MAX_READ_REGISTERS);
                    const res = await client.readInputRegisters(start, count);
                    values = res.response.body.values;
                    logLabel = 'Input';
                } else if (type === 'coils') {
                    count = Math.min(rawCount, MAX_READ_BITS);
                    const res = await client.readCoils(start, count);
                    values = res.response.body.valuesAsArray.slice(0, count).map(Boolean);
                    logLabel = 'Coils';
                } else if (type === 'discrete') {
                    count = Math.min(rawCount, MAX_READ_BITS);
                    const res = await client.readDiscreteInputs(start, count);
                    values = res.response.body.valuesAsArray.slice(0, count).map(Boolean);
                    logLabel = 'Discrete';
                } else {
                    continue;
                }

                // 处理返回的数据 (更新缓存 + 推送前端)
                updateCache(type, start, values);

                // 全量录制：每次轮询都记录所有寄存器值，不论是否变化
                if (isRecording) {
                    recordSnapshot(type, start, values);
                }

                // 发送流量日志到前端
                io.emit('log', {
                    timestamp: Date.now(),
                    direction: 'RX',
                    message: `Read ${logLabel} [${start}-${start + count - 1}]`
                });
            }
        } catch (err) {
            console.error('Polling Error:', err.message);
        } finally {
            isPollingTickRunning = false;
        }
    }, currentPollingInterval);
}

function stopPolling() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
    }
}

function updateCache(type, startAddress, values) {
    let changed = false;
    const isNumericRegister = type === 'holding' || type === 'input';

    values.forEach((val, idx) => {
        const addr = startAddress + idx;

        // 报警逻辑：仅对数值寄存器类型生效，带去重，只在值首次超过阈值时报警，恢复后清除
        if (isNumericRegister) {
            const alarmKey = `${type}:${addr}`;
            if (val > ALARM_THRESHOLD) {
                if (!activeAlarms.has(alarmKey)) {
                    activeAlarms.add(alarmKey);
                    io.emit('alarm', {
                        timestamp: Date.now(),
                        message: `Register ${type}[${addr}] value ${val} exceeds threshold ${ALARM_THRESHOLD}`
                    });
                }
            } else {
                activeAlarms.delete(alarmKey);
            }
        }

        if (registerCache[type][addr] !== val) {
            registerCache[type][addr] = val;
            changed = true;
        }
    });

    if (changed) {
        io.emit('data_update', { type, startAddress, values });
    }
}

async function writeRegister(type, address, value, dataType = 'UInt16') {
    if (!isConnected || !client) throw new Error('Not connected');

    if (type === 'holding') {
        const registers = valueToRegisters(value, dataType);
        if (registers.length === 1) {
            await client.writeSingleRegister(address, registers[0]);
        } else {
            await client.writeMultipleRegisters(address, registers);
        }
    } else if (type === 'coils') {
        await client.writeSingleCoil(address, value);
    }

    io.emit('log', {
        timestamp: Date.now(),
        direction: 'TX',
        message: `Write ${type} [${address}] = ${value} (${dataType})`
    });
}

// Recording constraints
let recordingRanges = null; // null means record all

function startRecording(scenarioName, ranges = null) {
    isRecording = true;
    currentScenario = scenarioName;
    recordingRanges = ranges;
    recordingStartTime = Date.now();
    io.emit('status_change', getStatus());
    console.log(`Started recording scenario: ${scenarioName} with ranges:`, ranges || 'ALL');
}

function stopRecording() {
    isRecording = false;
    recordingRanges = null;
    // 刷盘所有缓冲区，确保数据完整保存 (本地文件模式)
    iotdbManager.flushAllBuffers();
    currentScenario = null;
    io.emit('status_change', getStatus());
    console.log('Stopped recording');
}

function recordData(type, address, value) {
    // Check if address is within recording ranges
    if (recordingRanges && Array.isArray(recordingRanges) && recordingRanges.length > 0) {
        let inRange = false;
        for (const range of recordingRanges) {
            if (address >= range.start && address < (range.start + range.count)) {
                inRange = true;
                break;
            }
        }
        if (!inRange) return;
    }

    const timestamp = Date.now() - recordingStartTime;
    iotdbManager.insertData(currentScenario, timestamp, type, address, value);
}

/**
 * 全量快照录制：记录一次轮询返回的所有寄存器值
 * 不论值是否发生变化，每次轮询都完整记录，确保时序回放的完整性
 */
function recordSnapshot(type, startAddress, values) {
    const timestamp = Date.now() - recordingStartTime;
    values.forEach((val, idx) => {
        const addr = startAddress + idx;

        // 按录制范围过滤
        if (recordingRanges && Array.isArray(recordingRanges) && recordingRanges.length > 0) {
            let inRange = false;
            for (const range of recordingRanges) {
                if (addr >= range.start && addr < (range.start + range.count)) {
                    inRange = true;
                    break;
                }
            }
            if (!inRange) return;
        }

        iotdbManager.insertData(currentScenario, timestamp, type, addr, val);
    });
}

async function startPlayback(scenarioName) {
    if (isPlaying) return;
    isPlaying = true;
    io.emit('status_change', getStatus());

    const dataPoints = await iotdbManager.getData(scenarioName);
    console.log(`Playing back ${dataPoints.length} points for ${scenarioName} (Speed: ${playbackSpeed}x, Loop: ${playbackLoop})`);

    playScenario(dataPoints);
}

function playScenario(dataPoints) {
    if (!isPlaying) return;

    // 回放前检查连接状态
    if (!isConnected || !client) {
        console.error('Playback aborted: not connected');
        stopPlayback();
        return;
    }

    // Pre-process data into batches (使用副本避免修改原始数组)
    const batches = groupDataPoints([...dataPoints]);
    console.log(`Playback optimized: ${dataPoints.length} points merged into ${batches.length} batches`);

    let currentIndex = 0;
    const startTime = Date.now();

    const playNext = () => {
        if (!isPlaying) return;
        // 每次操作前检查连接状态
        if (!isConnected || !client) {
            console.error('Playback stopped: connection lost');
            stopPlayback();
            return;
        }
        if (currentIndex >= batches.length) {
            if (playbackLoop) {
                console.log('Looping playback...');
                currentIndex = 0;
                playScenario(dataPoints);
            } else {
                stopPlayback();
            }
            return;
        }

        const batch = batches[currentIndex];
        // Target Time = Start Time + (Batch Timestamp / Speed)
        const targetTime = startTime + (batch.timestamp / playbackSpeed);
        const now = Date.now();
        const delay = Math.max(0, targetTime - now);

        playbackTimeout = setTimeout(async () => {
            if (!isPlaying || !isConnected || !client) return;
            try {
                // Execute all operations in the batch
                const promises = batch.operations.map(async op => {
                    if (op.type === 'holding') {
                        if (op.values.length === 1) {
                            await client.writeSingleRegister(op.address, op.values[0]);
                        } else {
                            await client.writeMultipleRegisters(op.address, op.values);
                        }
                    } else if (op.type === 'coils') {
                        if (op.values.length === 1) {
                            await client.writeSingleCoil(op.address, op.values[0]);
                        } else {
                            await client.writeMultipleCoils(op.address, op.values);
                        }
                    }
                });
                await Promise.all(promises);
            } catch (e) {
                console.error('Playback error:', e.message);
            }
            currentIndex++;
            playNext();
        }, delay);
    };

    playNext();
}

/**
 * Group data points by timestamp and contiguous addresses
 * 注意: 会对传入的数组进行排序，调用方应传入副本
 */
function groupDataPoints(dataPoints) {
    if (!dataPoints.length) return [];

    // 1. Sort by timestamp
    dataPoints.sort((a, b) => a.timestamp - b.timestamp);

    // 2. Group by timestamp keys (tolerance 20ms to allow small jitter)
    const groups = [];
    let currentGroup = {
        timestamp: dataPoints[0].timestamp,
        points: [dataPoints[0]]
    };

    for (let i = 1; i < dataPoints.length; i++) {
        const point = dataPoints[i];
        if (point.timestamp - currentGroup.timestamp < 20) {
            currentGroup.points.push(point);
        } else {
            groups.push(currentGroup);
            currentGroup = {
                timestamp: point.timestamp,
                points: [point]
            };
        }
    }
    groups.push(currentGroup);

    // 3. Optimize each group (merge contiguous registers)
    return groups.map(group => {
        const byType = {};
        group.points.forEach(p => {
            if (!byType[p.type]) byType[p.type] = [];
            byType[p.type].push(p);
        });

        const operations = [];

        for (const type in byType) {
            // 同时间桶内相同地址去重（保留最新值）并按地址升序排列
            const dedupMap = new Map();
            for (const p of byType[type]) {
                dedupMap.set(p.address, p);
            }
            const points = [...dedupMap.values()].sort((a, b) => a.address - b.address);

            if (points.length === 0) continue;

            // 按 Modbus 协议单帧写入上限切分连续块 (FC16=123, FC15=1968)
            const maxChunkSize = type === 'coils' ? MAX_WRITE_COILS : MAX_WRITE_REGISTERS;

            // Find contiguous blocks
            let blockStart = points[0];
            let currentBlock = [points[0].value];

            for (let i = 1; i < points.length; i++) {
                const p = points[i];
                const prev = points[i - 1];

                if (p.address === prev.address + 1 && currentBlock.length < maxChunkSize) {
                    currentBlock.push(p.value);
                } else {
                    operations.push({
                        type,
                        address: blockStart.address,
                        values: currentBlock
                    });
                    blockStart = p;
                    currentBlock = [p.value];
                }
            }
            operations.push({
                type,
                address: blockStart.address,
                values: currentBlock
            });
        }

        return {
            timestamp: group.timestamp,
            operations
        };
    });
}

function stopPlayback() {
    isPlaying = false;
    if (playbackTimeout) clearTimeout(playbackTimeout);
    io.emit('status_change', getStatus());
}

module.exports = {
    init,
    connect,
    disconnect,
    writeRegister,
    startRecording,
    stopRecording,
    startPlayback,
    stopPlayback,
    getStatus,
    getState,
    getPollingConfig,
    setPollingConfig,
    setPlaybackSettings,
    groupDataPoints
};
