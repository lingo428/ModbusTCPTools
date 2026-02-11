/**
 * Modbus 公共工具模块
 * 提供数据类型转换、帧解析等通用功能
 */

// ============== 数据类型转换 ==============

/**
 * UInt16 转 Int16
 */
function toInt16(uint16) {
    return (uint16 << 16) >> 16;
}

/**
 * 两个 UInt16 转 Int32 (Big Endian)
 */
function toInt32(high, low) {
    if (high === undefined || low === undefined) return null;
    const buf = Buffer.alloc(4);
    buf.writeUInt16BE(high, 0);
    buf.writeUInt16BE(low, 2);
    return buf.readInt32BE(0);
}

/**
 * 两个 UInt16 转 Float32 (Big Endian)
 */
function toFloat32(high, low) {
    if (high === undefined || low === undefined) return null;
    const buf = Buffer.alloc(4);
    buf.writeUInt16BE(high, 0);
    buf.writeUInt16BE(low, 2);
    return buf.readFloatBE(0);
}

/**
 * Int32 转两个 UInt16 (Big Endian)
 */
function fromInt32(value) {
    const buf = Buffer.alloc(4);
    buf.writeInt32BE(Math.round(value), 0);
    return [buf.readUInt16BE(0), buf.readUInt16BE(2)];
}

/**
 * Float32 转两个 UInt16 (Big Endian)
 */
function fromFloat32(value) {
    const buf = Buffer.alloc(4);
    buf.writeFloatBE(value, 0);
    return [buf.readUInt16BE(0), buf.readUInt16BE(2)];
}

/**
 * 根据数据类型转换值为寄存器数组
 */
function valueToRegisters(value, dataType) {
    switch (dataType) {
        case 'UInt16':
            return [Math.round(value) & 0xFFFF];
        case 'Int16':
            let int16Val = Math.round(value);
            if (int16Val < 0) int16Val = 0x10000 + int16Val;
            return [int16Val & 0xFFFF];
        case 'Int32':
            return fromInt32(value);
        case 'Float32':
            return fromFloat32(value);
        default:
            return [Math.round(value) & 0xFFFF];
    }
}

// ============== Modbus TCP 帧缓冲区 ==============

/**
 * Modbus TCP 帧缓冲区类
 * 处理 TCP 粘包(Sticky Packet) / 拆包(Split Packet) 问题
 * 
 * 原理说明：
 * TCP 是流式协议，不保证一次接收的数据正好是一个完整的 Modbus 报文。
 * 可能出现的情况：
 * 1. 粘包：一次收到多个 Modbus 请求（例如 [Req1][Req2]）
 * 2. 拆包/半包：一个请求被分成了两次接收（例如 [Req1_Part1] ... [Req1_Part2]）
 * 
 * 解决方案：
 *利用 Modbus TCP 协议头（MBAP）中的 Length 字段来确定每个报文的实际长度，
 * 从而精确地从字节流中切分出完整的报文。
 */
class ModbusFrameBuffer {
    constructor() {
        this.buffer = Buffer.alloc(0);
    }

    /**
     * 添加接收的数据并尝试解析完整帧
     * @param {Buffer} data 新接收到的 TCP 数据片段
     * @returns {Buffer[]} 解析出的完整 Modbus 帧数组
     */
    push(data) {
        // 1. 追加数据：无论收到什么，先拼接到现有缓冲区的末尾
        // 这是处理“拆包”的关键，等待后续数据补全
        this.buffer = Buffer.concat([this.buffer, data]);

        const frames = [];

        // 2. 循环解析：只要缓冲区足够大，就尝试切分
        // 这是处理“粘包”的关键，一次可能切分出多个帧
        while (this.buffer.length >= 7) { // 最小 MBAP header = 7 bytes
            // Modbus TCP 报文结构:
            // [Transaction ID (2)][Protocol ID (2)][Length (2)][Unit ID (1)][Function Code (1)][Data...]
            // Length 字段在偏移量 4 的位置，占 2 字节

            // 3. 读取 MBAP header 中的长度字段 (表示 UnitID + PDU 的总长度)
            const length = this.buffer.readUInt16BE(4);

            // 计算当前报文的总长度 = MBAP头前6字节 + 后面 Length 字段指示的字节数
            const frameLength = 6 + length;

            // 4. 完整性检查：缓冲区里的数据够不够一个整包？
            if (this.buffer.length >= frameLength) {
                // 够了 -> 提取完整帧
                const frame = this.buffer.slice(0, frameLength);
                frames.push(frame);

                // 5. 移动缓冲区窗口：移除已解析的帧，保留剩下的数据继续下一次循环
                this.buffer = this.buffer.slice(frameLength);
            } else {
                // 不够 -> 说明是“半包”或“拆包”，停止解析，等待更多数据 push 进来
                break;
            }
        }

        // 6. 安全保护：防止恶意攻击或异常导致缓冲区无限膨胀
        if (this.buffer.length > 10240) {
            console.warn('ModbusFrameBuffer: Buffer overflow, clearing...');
            this.buffer = Buffer.alloc(0);
        }

        return frames;
    }

    /**
     * 清空缓冲区
     */
    clear() {
        this.buffer = Buffer.alloc(0);
    }
}

// ============== 输入验证 ==============

/**
 * 验证端口号
 */
function validatePort(port) {
    const p = parseInt(port);
    if (isNaN(p) || p < 1 || p > 65535) {
        throw new Error('端口号必须在 1-65535 之间');
    }
    return p;
}

/**
 * 验证寄存器地址
 */
function validateAddress(address, max = 65535) {
    const addr = parseInt(address);
    if (isNaN(addr) || addr < 0 || addr > max) {
        throw new Error(`地址必须在 0-${max} 之间`);
    }
    return addr;
}

/**
 * 验证数据类型
 */
function validateDataType(dataType) {
    const validTypes = ['UInt16', 'Int16', 'Int32', 'Float32'];
    if (!validTypes.includes(dataType)) {
        throw new Error(`数据类型必须是: ${validTypes.join(', ')}`);
    }
    return dataType;
}

/**
 * 验证写入模式
 */
function validateWriteMode(mode) {
    const validModes = ['fixed', 'increment', 'decrement', 'random', 'sine', 'square', 'sawtooth', 'triangle'];
    if (!validModes.includes(mode)) {
        throw new Error(`写入模式必须是: ${validModes.join(', ')}`);
    }
    return mode;
}

/**
 * 验证时间间隔
 */
function validateInterval(interval, min = 10, max = 3600000) {
    const val = parseInt(interval);
    if (isNaN(val) || val < min || val > max) {
        throw new Error(`时间间隔必须在 ${min}-${max}ms 之间`);
    }
    return val;
}

/**
 * 验证 IP 地址格式
 */
function validateHost(host) {
    if (!host || typeof host !== 'string') {
        throw new Error('IP 地址不能为空');
    }
    // 简单验证 IPv4 格式
    const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
    const hostnameRegex = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;
    if (!ipv4Regex.test(host) && !hostnameRegex.test(host) && host !== 'localhost') {
        throw new Error('IP 地址格式无效');
    }
    return host;
}

module.exports = {
    // 数据类型转换
    toInt16,
    toInt32,
    toFloat32,
    fromInt32,
    fromFloat32,
    valueToRegisters,
    // 帧缓冲区
    ModbusFrameBuffer,
    // 验证
    validatePort,
    validateAddress,
    validateDataType,
    validateWriteMode,
    validateInterval,
    validateHost
};
