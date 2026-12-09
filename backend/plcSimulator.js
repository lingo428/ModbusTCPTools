/**
 * PLC 模拟器模块 - Modbus TCP Server (从站)
 * 模拟真实PLC的寄存器，允许外部主站连接读写数据
 */

const net = require('net');
const { ModbusFrameBuffer } = require('./modbusUtils');

let io = null;
let server = null;
let isRunning = false;
let serverPort = process.env.PLC_DEFAULT_PORT || 502;
let bindAddress = '0.0.0.0';  // 默认绑定所有接口
let connectedClients = [];

// 寄存器存储 - 按真实PLC规格模拟内存区域
const REGISTER_SIZE = parseInt(process.env.REGISTER_SIZE) || 10000;
const MAX_READ_BITS = 2000;
const MAX_READ_REGISTERS = 125;
const MAX_WRITE_COILS = 1968;
const MAX_WRITE_REGISTERS = 123;
const registers = {
    // 0xxxx 区: 线圈 (Coils) - 可读可写，布尔值
    coils: new Array(REGISTER_SIZE).fill(false),           // FC01, FC05, FC15

    // 1xxxx 区: 离散输入 (Discrete Inputs) - 只读，布尔值
    discrete: new Array(REGISTER_SIZE).fill(false),        // FC02

    // 4xxxx 区: 保持寄存器 (Holding Registers) - 可读可写，16位字
    holding: new Array(REGISTER_SIZE).fill(0),             // FC03, FC06, FC16

    // 3xxxx 区: 输入寄存器 (Input Registers) - 只读，16位字
    input: new Array(REGISTER_SIZE).fill(0)                // FC04
};

// 操作日志
const operationLogs = [];
const MAX_LOGS = 100;

function init(socketIo) {
    io = socketIo;
}

function getStatus() {
    return {
        isRunning,
        port: serverPort,
        bindAddress: bindAddress,
        clientCount: connectedClients.length,
        clients: connectedClients.map(c => ({ address: c.address, connectedAt: c.connectedAt }))
    };
}

function getRegisters(type, start, count) {
    if (!registers[type]) return [];
    const end = Math.min(start + count, REGISTER_SIZE);
    return registers[type].slice(start, end);
}

function setRegister(type, address, value, dataType = 'UInt16') {
    if (!registers[type] || address < 0 || address >= REGISTER_SIZE) {
        throw new Error('Invalid register address');
    }

    if (type === 'coils' || type === 'discrete') {
        registers[type][address] = Boolean(value);
        addLog('WRITE', `Set ${type}[${address}] = ${value ? 1 : 0}`);
    } else {
        // holding 或 input 寄存器
        if (dataType === 'UInt16' || dataType === 'Int16') {
            registers[type][address] = value & 0xFFFF;
            addLog('WRITE', `Set ${type}[${address}] = ${value} (${dataType})`);
        } else if (dataType === 'Int32' || dataType === 'UInt32' || dataType === 'Float32') {
            if (address + 1 >= REGISTER_SIZE) {
                throw new Error(`Invalid register address: ${dataType} requires 2 contiguous registers`);
            }
            const buf = Buffer.alloc(4);
            if (dataType === 'Int32') {
                buf.writeInt32BE(Math.trunc(value), 0);
            } else if (dataType === 'UInt32') {
                buf.writeUInt32BE(Math.trunc(value) >>> 0, 0);
            } else {
                buf.writeFloatBE(value, 0);
            }
            registers[type][address] = buf.readUInt16BE(0);       // 高位
            registers[type][address + 1] = buf.readUInt16BE(2);   // 低位
            addLog('WRITE', `Set ${type}[${address}-${address + 1}] = ${value} (${dataType}) → [${registers[type][address]}, ${registers[type][address + 1]}]`);
        }
    }

    // 通知前端刷新 - 对于32位类型需要刷新两个寄存器
    if (io) {
        const count = (dataType === 'Int32' || dataType === 'UInt32' || dataType === 'Float32') ? 2 : 1;
        io.emit('plc_register_update', { type, address, value, dataType, count });
    }
}

function setMultipleRegisters(type, startAddress, values) {
    values.forEach((val, idx) => {
        const addr = startAddress + idx;
        if (addr < REGISTER_SIZE) {
            if (type === 'coils' || type === 'discrete') {
                registers[type][addr] = Boolean(val);
            } else {
                registers[type][addr] = val & 0xFFFF;
            }
        }
    });
    addLog('WRITE', `Set ${type}[${startAddress}-${startAddress + values.length - 1}]`);

    if (io) {
        io.emit('plc_register_update', { type, startAddress, count: values.length });
    }
}

function addLog(direction, message) {
    const log = {
        timestamp: Date.now(),
        direction,
        message
    };
    operationLogs.unshift(log);
    if (operationLogs.length > MAX_LOGS) {
        operationLogs.pop();
    }
    if (io) {
        io.emit('plc_log', log);
    }
}

function getLogs() {
    return operationLogs;
}

/**
 * 处理 Modbus 请求的核心逻辑
 * 解析 MBAP 头和功能码 (Function Code)，分发到对应的处理函数
 */
function handleModbusRequest(data, clientInfo) {
    if (data.length < 8) return null;

    // 解析 MBAP Header (Modbus Application Protocol Header)
    const transactionId = data.readUInt16BE(0); // 事务 ID (原样返回)
    const protocolId = data.readUInt16BE(2);    // 协议 ID (0 = Modbus TCP)
    const length = data.readUInt16BE(4);        // 后续数据长度
    const unitId = data.readUInt8(6);           // 单元标识符 (从站 ID)
    const functionCode = data.readUInt8(7);     // 功能码

    let response = null;

    try {
        switch (functionCode) {
            case 0x01: // Read Coils (读线圈)
                response = handleReadBits(data, 'coils', transactionId, unitId);
                addLog('RX', `[${clientInfo}] FC01 Read Coils`);
                break;
            case 0x02: // Read Discrete Inputs (读离散输入)
                response = handleReadBits(data, 'discrete', transactionId, unitId);
                addLog('RX', `[${clientInfo}] FC02 Read Discrete Inputs`);
                break;
            case 0x03: // Read Holding Registers (读保持寄存器)
                response = handleReadRegisters(data, 'holding', transactionId, unitId);
                addLog('RX', `[${clientInfo}] FC03 Read Holding Registers`);
                break;
            case 0x04: // Read Input Registers (读输入寄存器)
                response = handleReadRegisters(data, 'input', transactionId, unitId);
                addLog('RX', `[${clientInfo}] FC04 Read Input Registers`);
                break;
            case 0x05: // Write Single Coil (写单个线圈)
                response = handleWriteSingleCoil(data, transactionId, unitId);
                addLog('RX', `[${clientInfo}] FC05 Write Single Coil`);
                break;
            case 0x06: // Write Single Register (写单个寄存器)
                response = handleWriteSingleRegister(data, transactionId, unitId);
                addLog('RX', `[${clientInfo}] FC06 Write Single Register`);
                break;
            case 0x0F: // Write Multiple Coils (写多个线圈)
                response = handleWriteMultipleCoils(data, transactionId, unitId);
                addLog('RX', `[${clientInfo}] FC15 Write Multiple Coils`);
                break;
            case 0x10: // Write Multiple Registers (写多个寄存器)
                response = handleWriteMultipleRegisters(data, transactionId, unitId);
                addLog('RX', `[${clientInfo}] FC16 Write Multiple Registers`);
                break;
            default:
                // 不支持的功能码 -> 返回异常响应 (Exception Code 0x01: Illegal Function)
                response = createExceptionResponse(transactionId, unitId, functionCode, 0x01);
                addLog('RX', `[${clientInfo}] Unsupported FC: ${functionCode}`);
        }
    } catch (err) {
        console.error('Modbus handling error:', err);
        response = createExceptionResponse(transactionId, unitId, functionCode, 0x04);
    }

    return response;
}

function handleReadBits(data, type, transactionId, unitId) {
    const fc = type === 'coils' ? 0x01 : 0x02;
    if (data.length < 12) {
        return createExceptionResponse(transactionId, unitId, fc, 0x03);
    }

    const startAddress = data.readUInt16BE(8);
    const quantity = data.readUInt16BE(10);

    if (quantity < 1 || quantity > MAX_READ_BITS) {
        return createExceptionResponse(transactionId, unitId, fc, 0x03);
    }

    // 越界检查
    if (startAddress + quantity > REGISTER_SIZE) {
        return createExceptionResponse(transactionId, unitId, fc, 0x02);
    }

    const bits = registers[type].slice(startAddress, startAddress + quantity);
    const byteCount = Math.ceil(quantity / 8);
    const responseData = Buffer.alloc(byteCount);

    for (let i = 0; i < quantity; i++) {
        if (bits[i]) {
            responseData[Math.floor(i / 8)] |= (1 << (i % 8));
        }
    }

    return createResponse(transactionId, unitId, fc, byteCount, responseData);
}

function handleReadRegisters(data, type, transactionId, unitId) {
    const fc = type === 'holding' ? 0x03 : 0x04;
    if (data.length < 12) {
        return createExceptionResponse(transactionId, unitId, fc, 0x03);
    }

    const startAddress = data.readUInt16BE(8);
    const quantity = data.readUInt16BE(10);

    if (quantity < 1 || quantity > MAX_READ_REGISTERS) {
        return createExceptionResponse(transactionId, unitId, fc, 0x03);
    }

    // 越界检查
    if (startAddress + quantity > REGISTER_SIZE) {
        return createExceptionResponse(transactionId, unitId, fc, 0x02);
    }

    const values = registers[type].slice(startAddress, startAddress + quantity);
    const byteCount = quantity * 2;
    const responseData = Buffer.alloc(byteCount);

    values.forEach((val, idx) => {
        responseData.writeUInt16BE(val, idx * 2);
    });

    return createResponse(transactionId, unitId, fc, byteCount, responseData);
}

function handleWriteSingleCoil(data, transactionId, unitId) {
    if (data.length < 12) {
        return createExceptionResponse(transactionId, unitId, 0x05, 0x03);
    }

    const address = data.readUInt16BE(8);
    const rawValue = data.readUInt16BE(10);
    if (rawValue !== 0xFF00 && rawValue !== 0x0000) {
        return createExceptionResponse(transactionId, unitId, 0x05, 0x03);
    }
    const value = rawValue === 0xFF00;

    // 越界检查
    if (address >= REGISTER_SIZE) {
        return createExceptionResponse(transactionId, unitId, 0x05, 0x02);
    }

    registers.coils[address] = value;

    if (io) {
        io.emit('plc_register_update', { type: 'coils', address, value });
    }

    // Echo request (standard response for FC05)
    return data.slice(0, 12);
}

function handleWriteSingleRegister(data, transactionId, unitId) {
    if (data.length < 12) {
        return createExceptionResponse(transactionId, unitId, 0x06, 0x03);
    }

    const address = data.readUInt16BE(8);
    const value = data.readUInt16BE(10);

    // 越界检查
    if (address >= REGISTER_SIZE) {
        return createExceptionResponse(transactionId, unitId, 0x06, 0x02);
    }

    registers.holding[address] = value;

    if (io) {
        io.emit('plc_register_update', { type: 'holding', address, value });
    }

    // Echo request (standard response for FC06)
    return data.slice(0, 12);
}

function handleWriteMultipleCoils(data, transactionId, unitId) {
    if (data.length < 13) {
        return createExceptionResponse(transactionId, unitId, 0x0F, 0x03);
    }

    const startAddress = data.readUInt16BE(8);
    const quantity = data.readUInt16BE(10);
    const byteCount = data.readUInt8(12);
    const expectedByteCount = Math.ceil(quantity / 8);

    if (
        quantity < 1 ||
        quantity > MAX_WRITE_COILS ||
        byteCount !== expectedByteCount ||
        data.length < 13 + byteCount
    ) {
        return createExceptionResponse(transactionId, unitId, 0x0F, 0x03);
    }

    // 越界检查
    if (startAddress + quantity > REGISTER_SIZE) {
        return createExceptionResponse(transactionId, unitId, 0x0F, 0x02);
    }

    for (let i = 0; i < quantity; i++) {
        const byteIndex = 13 + Math.floor(i / 8);
        const bitIndex = i % 8;
        registers.coils[startAddress + i] = Boolean((data[byteIndex] >> bitIndex) & 1);
    }

    if (io) {
        io.emit('plc_register_update', { type: 'coils', startAddress, quantity });
    }

    // Response: Transaction ID + Protocol + Length + Unit ID + FC + Start + Quantity
    const response = Buffer.alloc(12);
    response.writeUInt16BE(transactionId, 0);
    response.writeUInt16BE(0, 2);  // Protocol ID
    response.writeUInt16BE(6, 4);  // Length
    response.writeUInt8(unitId, 6);
    response.writeUInt8(0x0F, 7);
    response.writeUInt16BE(startAddress, 8);
    response.writeUInt16BE(quantity, 10);
    return response;
}

function handleWriteMultipleRegisters(data, transactionId, unitId) {
    if (data.length < 13) {
        return createExceptionResponse(transactionId, unitId, 0x10, 0x03);
    }

    const startAddress = data.readUInt16BE(8);
    const quantity = data.readUInt16BE(10);
    const byteCount = data.readUInt8(12);
    const expectedByteCount = quantity * 2;

    if (
        quantity < 1 ||
        quantity > MAX_WRITE_REGISTERS ||
        byteCount !== expectedByteCount ||
        data.length < 13 + byteCount
    ) {
        return createExceptionResponse(transactionId, unitId, 0x10, 0x03);
    }

    // 越界检查
    if (startAddress + quantity > REGISTER_SIZE) {
        return createExceptionResponse(transactionId, unitId, 0x10, 0x02);
    }

    for (let i = 0; i < quantity; i++) {
        registers.holding[startAddress + i] = data.readUInt16BE(13 + i * 2);
    }

    if (io) {
        io.emit('plc_register_update', { type: 'holding', startAddress, quantity });
    }

    // Response
    const response = Buffer.alloc(12);
    response.writeUInt16BE(transactionId, 0);
    response.writeUInt16BE(0, 2);
    response.writeUInt16BE(6, 4);
    response.writeUInt8(unitId, 6);
    response.writeUInt8(0x10, 7);
    response.writeUInt16BE(startAddress, 8);
    response.writeUInt16BE(quantity, 10);
    return response;
}

function createResponse(transactionId, unitId, functionCode, byteCount, data) {
    const response = Buffer.alloc(9 + data.length);
    response.writeUInt16BE(transactionId, 0);
    response.writeUInt16BE(0, 2);  // Protocol ID
    response.writeUInt16BE(3 + data.length, 4);  // Length
    response.writeUInt8(unitId, 6);
    response.writeUInt8(functionCode, 7);
    response.writeUInt8(byteCount, 8);
    data.copy(response, 9);
    return response;
}

function createExceptionResponse(transactionId, unitId, functionCode, exceptionCode) {
    const response = Buffer.alloc(9);
    response.writeUInt16BE(transactionId, 0);
    response.writeUInt16BE(0, 2);
    response.writeUInt16BE(3, 4);
    response.writeUInt8(unitId, 6);
    response.writeUInt8(functionCode | 0x80, 7);  // Error: FC + 0x80
    response.writeUInt8(exceptionCode, 8);
    return response;
}

function start(port = 502, address = '0.0.0.0') {
    return new Promise((resolve, reject) => {
        if (isRunning) {
            reject(new Error('Server already running'));
            return;
        }

        serverPort = port;
        bindAddress = address;
        server = net.createServer((socket) => {
            const clientInfo = `${socket.remoteAddress}:${socket.remotePort}`;
            console.log(`PLC Simulator: Client connected from ${clientInfo}`);

            const clientEntry = {
                address: clientInfo,
                connectedAt: Date.now(),
                socket
            };
            connectedClients.push(clientEntry);

            addLog('CONN', `Client connected: ${clientInfo}`);
            if (io) {
                io.emit('plc_status_change', getStatus());
            }

            // 创建帧缓冲区处理 TCP 粘包/拆包 (使用 modbusUtils 中的工具类)
            const frameBuffer = new ModbusFrameBuffer();

            socket.on('data', (data) => {
                // 1. 将收到的数据推入缓冲区
                // 2. 尝试从缓冲区中解析出完整的一个或多个 Modbus 帧
                const frames = frameBuffer.push(data);

                // 3. 逐个处理解析出的完整帧
                for (const frame of frames) {
                    const response = handleModbusRequest(frame, clientInfo);
                    if (response) {
                        socket.write(response); // 发送响应回客户端
                    }
                }
            });

            socket.on('close', () => {
                console.log(`PLC Simulator: Client disconnected ${clientInfo}`);
                connectedClients = connectedClients.filter(c => c.socket !== socket);
                addLog('DISCONN', `Client disconnected: ${clientInfo}`);
                if (io) {
                    io.emit('plc_status_change', getStatus());
                }
            });

            socket.on('error', (err) => {
                console.error(`PLC Simulator: Socket error from ${clientInfo}:`, err.message);
            });
        });

        server.on('error', (err) => {
            console.error('PLC Simulator Server Error:', err.message);
            reject(err);
        });

        server.listen(port, bindAddress, () => {
            isRunning = true;
            console.log(`PLC Simulator: Modbus TCP Server started on ${bindAddress}:${port}`);
            addLog('SERVER', `Started on ${bindAddress}:${port}`);
            if (io) {
                io.emit('plc_status_change', getStatus());
            }
            resolve();
        });
    });
}

function stop() {
    return new Promise((resolve) => {
        if (!isRunning || !server) {
            resolve();
            return;
        }

        // 关闭所有客户端连接
        connectedClients.forEach(c => {
            c.socket.destroy();
        });
        connectedClients = [];

        server.close(() => {
            isRunning = false;
            console.log('PLC Simulator: Server stopped');
            addLog('SERVER', 'Stopped');
            if (io) {
                io.emit('plc_status_change', getStatus());
            }
            resolve();
        });
    });
}

// 获取所有寄存器状态 (用于前端初始化)
function getAllRegisters() {
    return {
        coils: getRegisters('coils', 0, 100),
        discrete: getRegisters('discrete', 0, 100),
        holding: getRegisters('holding', 0, 100),
        input: getRegisters('input', 0, 100)
    };
}

module.exports = {
    init,
    start,
    stop,
    getStatus,
    getRegisters,
    setRegister,
    setMultipleRegisters,
    setRegistersRange: setMultipleRegisters, // 兼容别名
    getAllRegisters,
    getLogs,
    handleModbusRequest,
    REGISTER_SIZE
};
