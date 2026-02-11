const axios = require('axios');
const fs = require('fs');
const path = require('path');

/**
 * IoTDB 数据库管理模块
 * 负责将采集到的 Modbus 数据持久化存储
 * 
 * 存储策略:
 * 1. 优先使用 Apache IoTDB (REST API)
 * 2. 若 IoTDB 不可用，自动降级到本地 JSON 文件存储
 */
const IOTDB_URL = process.env.IOTDB_URL || 'http://127.0.0.1:18080/rest/v1';
const STORAGE_GROUP = process.env.IOTDB_STORAGE_GROUP || 'root.modbus_simulation';

// 本地文件存储路径
const LOCAL_DATA_DIR = path.join(__dirname, 'recordings');

// IoTDB 是否可用
let iotdbAvailable = false;

function init() {
    console.log('IoTDB Manager Initialized');
    // 确保本地存储目录存在
    if (!fs.existsSync(LOCAL_DATA_DIR)) {
        fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    }
    // 检测 IoTDB 是否可用
    checkIoTDBAvailability();
}

async function checkIoTDBAvailability() {
    try {
        await axios.get(`${IOTDB_URL}`, { timeout: 3000 });
        iotdbAvailable = true;
        console.log('[IoTDB] Connected successfully, using IoTDB storage');
        createStorageGroup();
    } catch (e) {
        iotdbAvailable = false;
        console.log('[IoTDB] Not available, falling back to local JSON file storage');
    }
}

function getStatus() {
    return {
        type: iotdbAvailable ? 'iotdb' : 'local_file',
        url: iotdbAvailable ? IOTDB_URL : LOCAL_DATA_DIR,
        iotdbAvailable
    };
}

// ============== IoTDB 存储方法 ==============

async function createStorageGroup() {
    try {
        await executeNonQuery(`CREATE STORAGE GROUP ${STORAGE_GROUP}`);
    } catch (e) {
        // Ignore if exists
    }
}

async function executeNonQuery(sql) {
    try {
        await axios.post(`${IOTDB_URL}/nonQuery`, { sql });
    } catch (error) {
        throw error;
    }
}

async function executeQuery(sql) {
    try {
        const response = await axios.post(`${IOTDB_URL}/query`, { sql });
        return response.data;
    } catch (error) {
        console.error('IoTDB Query Error:', error.response?.data || error.message);
        throw error;
    }
}

// ============== 本地文件存储方法 ==============

function getScenarioFilePath(scenarioName) {
    const safeName = scenarioName.replace(/[^a-zA-Z0-9_\-]/g, '_');
    return path.join(LOCAL_DATA_DIR, `${safeName}.json`);
}

/**
 * 加载本地场景数据
 * 兼容两种格式：
 *   - NDJSON (新): 每行一个 JSON 对象
 *   - JSON Array (旧): 整个文件是一个 JSON 数组
 */
function loadLocalScenario(scenarioName) {
    const filePath = getScenarioFilePath(scenarioName);
    if (fs.existsSync(filePath)) {
        try {
            const content = fs.readFileSync(filePath, 'utf8').trim();
            if (!content) return [];

            // 尝试判断格式：如果以 [ 开头，是旧的 JSON 数组格式
            if (content.charAt(0) === '[') {
                return JSON.parse(content);
            }

            // NDJSON 格式：按行解析
            return content.split('\n')
                .filter(line => line.trim())
                .map(line => JSON.parse(line));
        } catch (e) {
            console.error(`[Local] Failed to load scenario ${scenarioName}:`, e.message);
            return [];
        }
    }
    return [];
}

/**
 * 删除本地场景文件
 */
function deleteLocalScenario(scenarioName) {
    const filePath = getScenarioFilePath(scenarioName);
    if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        return true;
    }
    return false;
}

// ============== 通用接口 ==============

// 内存中的录制缓存 (用于本地文件模式)
const recordingBuffers = new Map();
// 打开的文件描述符缓存 (避免反复 open/close)
const openFileDescriptors = new Map();

async function insertData(scenarioName, timestamp, type, address, value) {
    if (iotdbAvailable) {
        // IoTDB 模式
        const safeScenario = scenarioName.replace(/[^a-zA-Z0-9_]/g, '_');
        const deviceId = `${STORAGE_GROUP}.${safeScenario}`;
        const measurement = `${type}_${address}`;
        const sql = `INSERT INTO ${deviceId}(timestamp, ${measurement}) VALUES(${timestamp}, ${value})`;
        try {
            await executeNonQuery(sql);
        } catch (e) {
            console.error(`Failed to insert data: ${sql}`, e.message);
            // 降级到本地存储
            insertDataLocal(scenarioName, timestamp, type, address, value);
        }
    } else {
        // 本地文件模式
        insertDataLocal(scenarioName, timestamp, type, address, value);
    }
}

function insertDataLocal(scenarioName, timestamp, type, address, value) {
    if (!recordingBuffers.has(scenarioName)) {
        recordingBuffers.set(scenarioName, []);
    }
    recordingBuffers.get(scenarioName).push({ timestamp, type, address, value });

    // 每 500 个数据点刷盘一次 (全量录制下约 1 秒刷一次)
    const buffer = recordingBuffers.get(scenarioName);
    if (buffer.length >= 500) {
        flushLocalBuffer(scenarioName);
    }
}

/**
 * 刷盘：使用 NDJSON 追加写入，避免读取-解析-合并-覆写整个文件
 * NDJSON = 每行一个 JSON 对象，适合流式追加
 */
function flushLocalBuffer(scenarioName) {
    const buffer = recordingBuffers.get(scenarioName);
    if (!buffer || buffer.length === 0) return;

    const filePath = getScenarioFilePath(scenarioName);
    try {
        // 将缓冲区数据序列化为 NDJSON 行
        const lines = buffer.map(p => JSON.stringify(p)).join('\n') + '\n';
        // 追加写入，不需要读取旧文件
        fs.appendFileSync(filePath, lines, 'utf8');
    } catch (e) {
        console.error(`[Local] Failed to flush buffer for ${scenarioName}:`, e.message);
    }
    recordingBuffers.set(scenarioName, []);
}

// 刷盘所有缓冲区 (录制停止时调用)
function flushAllBuffers() {
    for (const [scenarioName] of recordingBuffers) {
        flushLocalBuffer(scenarioName);
    }
}

async function getScenarios() {
    if (iotdbAvailable) {
        try {
            const result = await executeQuery(`SHOW DEVICES ${STORAGE_GROUP}`);
            return (result || []).map(row => {
                const device = row.devices || row[0];
                return device.split('.').pop();
            });
        } catch (e) {
            // 降级到本地
        }
    }

    // 本地文件模式：扫描 recordings 目录
    try {
        const files = fs.readdirSync(LOCAL_DATA_DIR);
        return files
            .filter(f => f.endsWith('.json'))
            .map(f => f.replace('.json', ''));
    } catch (e) {
        return [];
    }
}

async function getData(scenarioName) {
    if (iotdbAvailable) {
        try {
            const safeScenario = scenarioName.replace(/[^a-zA-Z0-9_]/g, '_');
            const deviceId = `${STORAGE_GROUP}.${safeScenario}`;
            const sql = `SELECT * FROM ${deviceId}`;
            const result = await executeQuery(sql);

            const points = [];
            const { expressions, timestamps, values } = result;

            if (!timestamps || !values) {
                // 降级到本地
                return loadLocalScenario(scenarioName);
            }

            timestamps.forEach((ts, idx) => {
                const rowValues = values[idx];
                rowValues.forEach((val, colIdx) => {
                    if (val !== null) {
                        const expr = expressions[colIdx];
                        const parts = expr.split('.');
                        const measurement = parts[parts.length - 1];
                        const [type, address] = measurement.split('_');

                        points.push({
                            timestamp: ts,
                            type,
                            address: parseInt(address),
                            value: val
                        });
                    }
                });
            });

            return points;
        } catch (e) {
            console.error('Failed to get data from IoTDB, trying local', e.message);
        }
    }

    // 本地文件模式
    return loadLocalScenario(scenarioName);
}

async function deleteScenario(scenarioName) {
    if (iotdbAvailable) {
        try {
            const safeScenario = scenarioName.replace(/[^a-zA-Z0-9_]/g, '_');
            const deviceId = `${STORAGE_GROUP}.${safeScenario}`;
            await executeNonQuery(`DELETE STORAGE GROUP ${deviceId}`);
        } catch (e) {
            console.error('Failed to delete from IoTDB:', e.message);
        }
    }
    // 同时删除本地文件 (如果存在)
    deleteLocalScenario(scenarioName);
    // 清除内存中的录制缓冲
    recordingBuffers.delete(scenarioName);
}

module.exports = {
    init,
    getStatus,
    insertData,
    getScenarios,
    getData,
    deleteScenario,
    flushAllBuffers
};
