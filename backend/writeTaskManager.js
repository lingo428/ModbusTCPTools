/**
 * Modbus TCP Write Task Manager
 * 负责管理写入任务、PID 控制器和与远程 Modbus 从站的通信
 */

const jsmodbus = require('jsmodbus');
const net = require('net');
const { valueToRegisters } = require('./modbusUtils');

let io = null;
let client = null;
let socket = null;

// 连接状态
let connectionState = {
    isConnected: false,
    host: '',
    port: 502,
    unitId: 1
};

// 写入任务存储
const tasks = new Map();
let taskIdCounter = 1;

// PID 控制器存储
const pidControllers = new Map();
let pidIdCounter = 1;

// 主循环定时器
let mainLoopTimer = null;
let isMainLoopRunning = false;
const MAIN_LOOP_INTERVAL = 10; // 10ms 主循环

// ============== 初始化 ==============
function init(socketIo) {
    io = socketIo;
    startMainLoop();
}

// ============== 连接管理 ==============
function connect(host, port, unitId = 1) {
    return new Promise((resolve, reject) => {
        // 如果已有连接，先彻底关闭旧连接
        if (socket) {
            socket.removeAllListeners();
            socket.destroy();
            socket = null;
            client = null;
        }
        stopAllTasks();
        stopAllPIDControllers();
        connectionState.isConnected = false;

        socket = new net.Socket();
        client = new jsmodbus.client.TCP(socket, parseInt(unitId) || 1);

        let resolved = false;

        socket.on('connect', () => {
            resolved = true;
            connectionState = {
                isConnected: true,
                host,
                port,
                unitId
            };
            emitStatus();
            addLog('CONN', `已连接到 ${host}:${port}`);
            resolve();
        });

        socket.on('error', (err) => {
            addLog('ERROR', `连接错误: ${err.message}`);
            if (!resolved) {
                resolved = true;
                reject(err);
            }
            // 连接已建立后的错误只记录日志
        });

        socket.on('close', () => {
            connectionState.isConnected = false;
            emitStatus();
            addLog('DISCONN', '连接已断开');
        });

        socket.connect({ host, port: parseInt(port) });
    });
}

function disconnect() {
    // 停止所有任务
    stopAllTasks();
    stopAllPIDControllers();
    if (socket) {
        socket.removeAllListeners();
        socket.destroy();
        socket = null;
        client = null;
    }
    connectionState.isConnected = false;
    emitStatus();
}

function getStatus() {
    return {
        ...connectionState,
        taskCount: tasks.size,
        runningTaskCount: [...tasks.values()].filter(t => t.isRunning).length,
        pidCount: pidControllers.size,
        runningPidCount: [...pidControllers.values()].filter(p => p.isRunning).length
    };
}

// ============== 写入任务管理 ==============
function createTask(config) {
    const id = `task_${taskIdCounter++}`;
    const task = {
        id,
        address: parseInt(config.address) || 0,
        dataType: config.dataType || 'UInt16',
        writeMode: config.writeMode || 'fixed',
        value: parseFloat(config.value) || 0,
        interval: parseInt(config.interval) || 1000,
        config: {
            min: parseFloat(config.min) || 0,
            max: parseFloat(config.max) || 65535,
            step: parseFloat(config.step) || 1,
            period: parseInt(config.period) || 1000
        },
        isRunning: false,
        lastWriteTime: 0,
        startTime: 0,
        currentValue: parseFloat(config.value) || 0
    };
    tasks.set(id, task);
    emitTaskUpdate(task);
    addLog('TASK', `创建任务 [${id}] 地址=${task.address} 模式=${task.writeMode}`);
    return id;
}

function createBatchTasks(addresses, config) {
    const createdIds = [];
    for (const addr of addresses) {
        const taskConfig = { ...config, address: addr };
        createdIds.push(createTask(taskConfig));
    }
    addLog('TASK', `批量创建 ${createdIds.length} 个任务`);
    return createdIds;
}

function updateTask(id, config) {
    const task = tasks.get(id);
    if (!task) throw new Error('任务不存在');

    Object.assign(task, {
        dataType: config.dataType || task.dataType,
        writeMode: config.writeMode || task.writeMode,
        value: config.value !== undefined ? parseFloat(config.value) : task.value,
        interval: config.interval !== undefined ? parseInt(config.interval) : task.interval,
        config: {
            min: config.min !== undefined ? parseFloat(config.min) : task.config.min,
            max: config.max !== undefined ? parseFloat(config.max) : task.config.max,
            step: config.step !== undefined ? parseFloat(config.step) : task.config.step,
            period: config.period !== undefined ? parseInt(config.period) : task.config.period
        }
    });
    emitTaskUpdate(task);
    return task;
}

function deleteTask(id) {
    const task = tasks.get(id);
    if (task) {
        task.isRunning = false;
        tasks.delete(id);
        addLog('TASK', `删除任务 [${id}]`);
    }
}

function startTask(id) {
    const task = tasks.get(id);
    if (task) {
        task.isRunning = true;
        task.startTime = Date.now();
        task.currentValue = task.value;
        emitTaskUpdate(task);
        addLog('TASK', `启动任务 [${id}]`);
    }
}

function stopTask(id) {
    const task = tasks.get(id);
    if (task) {
        task.isRunning = false;
        emitTaskUpdate(task);
        addLog('TASK', `停止任务 [${id}]`);
    }
}

function startAllTasks() {
    for (const task of tasks.values()) {
        task.isRunning = true;
        task.startTime = Date.now();
        task.currentValue = task.value;
        emitTaskUpdate(task);
    }
    addLog('TASK', `启动所有任务 (${tasks.size}个)`);
}

function stopAllTasks() {
    for (const task of tasks.values()) {
        task.isRunning = false;
        emitTaskUpdate(task);
    }
    addLog('TASK', '停止所有任务');
}

function getTasks() {
    return [...tasks.values()];
}

// ============== PID 控制器管理 ==============
function createPIDController(config) {
    const id = `pid_${pidIdCounter++}`;
    const controller = {
        id,
        name: config.name || `PID_${id}`,
        feedbackAddress: parseInt(config.feedbackAddress) || 0,
        outputAddress: parseInt(config.outputAddress) || 0,
        setpoint: parseFloat(config.setpoint) || 0,
        kp: parseFloat(config.kp) || 1.0,
        ki: parseFloat(config.ki) || 0,
        kd: parseFloat(config.kd) || 0,
        outputMin: parseFloat(config.outputMin) || 0,
        outputMax: parseFloat(config.outputMax) || 65535,
        sampleTime: parseInt(config.sampleTime) || 100,
        isRunning: false,
        // PID 内部状态
        integral: 0,
        lastError: 0,
        lastPV: 0,
        prevPV: undefined, // 用于微分计算，初始值为 undefined 表示首次运行
        lastOutput: 0,
        lastSampleTime: 0
    };
    pidControllers.set(id, controller);
    emitPIDUpdate(controller);
    addLog('PID', `创建PID控制器 [${controller.name}] SP=${controller.setpoint}`);
    return id;
}

function updatePIDController(id, config) {
    const controller = pidControllers.get(id);
    if (!controller) throw new Error('PID控制器不存在');

    Object.assign(controller, {
        name: config.name || controller.name,
        setpoint: config.setpoint !== undefined ? parseFloat(config.setpoint) : controller.setpoint,
        kp: config.kp !== undefined ? parseFloat(config.kp) : controller.kp,
        ki: config.ki !== undefined ? parseFloat(config.ki) : controller.ki,
        kd: config.kd !== undefined ? parseFloat(config.kd) : controller.kd,
        outputMin: config.outputMin !== undefined ? parseFloat(config.outputMin) : controller.outputMin,
        outputMax: config.outputMax !== undefined ? parseFloat(config.outputMax) : controller.outputMax,
        sampleTime: config.sampleTime !== undefined ? parseInt(config.sampleTime) : controller.sampleTime
    });
    emitPIDUpdate(controller);
    return controller;
}

function deletePIDController(id) {
    const controller = pidControllers.get(id);
    if (controller) {
        controller.isRunning = false;
        pidControllers.delete(id);
        addLog('PID', `删除PID控制器 [${controller.name}]`);
    }
}

function startPIDController(id) {
    const controller = pidControllers.get(id);
    if (controller) {
        controller.isRunning = true;
        controller.integral = 0;
        controller.lastError = 0;
        controller.prevPV = undefined;
        controller.lastSampleTime = Date.now();
        emitPIDUpdate(controller);
        addLog('PID', `启动PID控制器 [${controller.name}]`);
    }
}

function stopPIDController(id) {
    const controller = pidControllers.get(id);
    if (controller) {
        controller.isRunning = false;
        emitPIDUpdate(controller);
        addLog('PID', `停止PID控制器 [${controller.name}]`);
    }
}

function stopAllPIDControllers() {
    for (const controller of pidControllers.values()) {
        controller.isRunning = false;
        emitPIDUpdate(controller);
    }
}

function getPIDControllers() {
    return [...pidControllers.values()];
}

// ============== 主循环 ==============
function startMainLoop() {
    if (mainLoopTimer) return;
    mainLoopTimer = setInterval(async () => {
        if (isMainLoopRunning) return;
        if (!connectionState.isConnected || !client) return;

        isMainLoopRunning = true;
        try {
            const now = Date.now();

            // 处理写入任务
            for (const task of tasks.values()) {
                if (!task.isRunning) continue;
                if (now - task.lastWriteTime < task.interval) continue;

                try {
                    const value = calculateTaskValue(task, now);
                    await writeValue(task.address, value, task.dataType);
                    task.currentValue = value;
                    task.lastWriteTime = now;
                    emitTaskUpdate(task);
                } catch (err) {
                    addLog('ERROR', `任务[${task.id}]写入失败: ${err.message}`);
                }
            }

            // 处理 PID 控制器
            for (const controller of pidControllers.values()) {
                if (!controller.isRunning) continue;
                if (now - controller.lastSampleTime < controller.sampleTime) continue;

                try {
                    await processPIDController(controller, now);
                } catch (err) {
                    addLog('ERROR', `PID[${controller.name}]处理失败: ${err.message}`);
                }
            }
        } finally {
            isMainLoopRunning = false;
        }
    }, MAIN_LOOP_INTERVAL);
}

function stopMainLoop() {
    if (mainLoopTimer) {
        clearInterval(mainLoopTimer);
        mainLoopTimer = null;
    }
}

// ============== 值计算 ==============
function calculateTaskValue(task, now) {
    const elapsed = now - task.startTime;
    const { min, max, step, period } = task.config;
    const range = max - min;

    switch (task.writeMode) {
        case 'fixed':
            return task.value;

        case 'increment':
            let incVal = task.currentValue + step;
            if (incVal > max) incVal = min;
            return incVal;

        case 'decrement':
            let decVal = task.currentValue - step;
            if (decVal < min) decVal = max;
            return decVal;

        case 'random':
            return Math.random() * range + min;

        case 'sine':
            // 正弦波: min + (max-min)/2 * (1 + sin(2π * t/period))
            const sinePhase = (elapsed % period) / period * 2 * Math.PI;
            return min + (range / 2) * (1 + Math.sin(sinePhase));

        case 'square':
            // 方波: 周期前半为max, 后半为min
            const squarePhase = (elapsed % period) / period;
            return squarePhase < 0.5 ? max : min;

        case 'sawtooth':
            // 锯齿波: 线性从min到max, 然后瞬间归零
            const sawPhase = (elapsed % period) / period;
            return min + range * sawPhase;

        case 'triangle':
            // 三角波: 线性增加再线性减少
            const triPhase = (elapsed % period) / period;
            return triPhase < 0.5
                ? min + range * (triPhase * 2)
                : max - range * ((triPhase - 0.5) * 2);

        default:
            return task.value;
    }
}

// ============== PID 处理 ==============
function calculatePidStep(controller, pv, now) {
    const dt = (now - controller.lastSampleTime) / 1000; // 秒
    if (dt <= 0) {
        return null;
    }

    // 计算误差
    const error = controller.setpoint - pv;

    // P项
    const pTerm = controller.kp * error;

    // I项 (带抗饱和；ki 为 0 时不累加积分，避免后续开启 ki 时突跳)
    let iTerm = 0;
    if (controller.ki !== 0) {
        controller.integral += error * dt;
        const integralMax = Math.abs((controller.outputMax - controller.outputMin) / controller.ki);
        controller.integral = Math.max(-integralMax, Math.min(integralMax, controller.integral));
        iTerm = controller.ki * controller.integral;
    }

    // D项 (基于 PV 变化，避免设定值突变引起的微分冲击)
    const dPV = (pv - (controller.prevPV !== undefined ? controller.prevPV : pv)) / dt;
    const dTerm = -controller.kd * dPV;

    // 更新历史 PV 与当前 PV
    controller.prevPV = pv;
    controller.lastPV = pv;

    // 计算并限幅输出
    let output = pTerm + iTerm + dTerm;
    output = Math.max(controller.outputMin, Math.min(controller.outputMax, output));

    controller.lastOutput = output;
    controller.lastError = error;
    controller.lastSampleTime = now;

    return output;
}

async function processPIDController(controller, now) {
    // 读取反馈值 (PV)
    const pvData = await client.readHoldingRegisters(controller.feedbackAddress, 1);
    const pv = pvData.response.body.values[0];

    const output = calculatePidStep(controller, pv, now);
    if (output === null) {
        return;
    }

    // 写入输出
    await writeValue(controller.outputAddress, output, 'UInt16');

    emitPIDUpdate(controller);
}

// ============== Modbus 写入 ==============

async function writeValue(address, value, dataType) {
    if (!client || !connectionState.isConnected) {
        throw new Error('未连接');
    }

    const registers = valueToRegisters(value, dataType);

    // 如果是单个寄存器且是 UInt16/Int16，可以使用 writeSingleRegister
    // 但 writeMultipleRegisters 更通用，除了 coil
    // 这里我们统一使用 writeMultipleRegisters 处理Holding Registers
    // 除非我们需要特别优化 UInt16 (jsmodbus writeSingleRegister)

    if (registers.length === 1) {
        await client.writeSingleRegister(address, registers[0]);
    } else {
        await client.writeMultipleRegisters(address, registers);
    }
}

// ============== Socket 事件 ==============
function emitStatus() {
    if (io) {
        io.emit('writer_status_change', getStatus());
    }
}

function emitTaskUpdate(task) {
    if (io) {
        io.emit('writer_task_update', task);
    }
}

function emitPIDUpdate(controller) {
    if (io) {
        io.emit('writer_pid_update', controller);
    }
}

const logs = [];
const MAX_LOGS = 100;

function addLog(type, message) {
    const log = {
        timestamp: Date.now(),
        type,
        message
    };
    logs.unshift(log);
    if (logs.length > MAX_LOGS) logs.pop();

    if (io) {
        io.emit('writer_log', log);
    }
    console.log(`[Writer ${type}] ${message}`);
}

function getLogs() {
    return logs;
}

// ============== 导出 ==============
module.exports = {
    init,
    connect,
    disconnect,
    getStatus,
    // 任务
    createTask,
    createBatchTasks,
    updateTask,
    deleteTask,
    startTask,
    stopTask,
    startAllTasks,
    stopAllTasks,
    getTasks,
    // PID
    createPIDController,
    updatePIDController,
    deletePIDController,
    startPIDController,
    stopPIDController,
    getPIDControllers,
    // 日志
    getLogs,
    // 计算辅助函数（便于单元测试）
    calculateTaskValue,
    calculatePidStep,
    stopMainLoop
};
