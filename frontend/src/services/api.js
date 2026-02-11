import axios from 'axios';
import { io } from 'socket.io-client';
import { reactive } from 'vue';

// Use relative path for API calls in production/packaged mode.
// This ensures that if the server runs on port 18081, the frontend correctly talks to port 18081
// instead of trying to talk to the default 3000.
// If VITE_API_URL is not set, we assume we are served by the backend => use relative path.

// CRITICAL FIX: The .env file in frontend/ has VITE_API_URL hardcoded to localhost:3000.
// We MUST ignore that variable when building for production (DEV=false).
const isDev = import.meta.env.DEV;
const API_URL = isDev ? (import.meta.env.VITE_API_URL || 'http://localhost:3000/api') : '/api';
const SOCKET_URL = isDev ? (import.meta.env.VITE_SOCKET_URL || 'http://localhost:3000') : '/';

// DEBUG: Verify connection URL
console.log('Connecting to API:', API_URL);
// alert('Debug: API URL is ' + API_URL); // Uncomment if needed for visual feedback

export const socket = io(SOCKET_URL);

export const state = reactive({
    isConnected: false,
    isRecording: false,
    isPlaying: false,
    registers: {
        coils: {},
        discrete: {},
        holding: {},
        input: {}
    },
    // PLC模拟器状态
    plc: {
        isRunning: false,
        port: 502,
        bindAddress: '0.0.0.0',
        clientCount: 0,
        clients: [],
        registers: {
            coils: [],
            discrete: [],
            holding: [],
            input: []
        },
        logs: []
    },
    // 写入模拟器状态
    writer: {
        isConnected: false,
        host: '',
        port: 502,
        unitId: 1,
        taskCount: 0,
        runningTaskCount: 0,
        pidCount: 0,
        runningPidCount: 0,
        tasks: [],
        pidControllers: [],
        logs: [],
        onTaskUpdate: null,
        onPIDUpdate: null
    },
    // Modbus 轮询配置
    polling: {
        ranges: [{ start: 0, count: 100 }],
        interval: 200
    }
});

socket.on('initial_state', (data) => {
    updateState(data);
});

socket.on('status_change', (status) => {
    state.isConnected = status.isConnected;
    state.isRecording = status.isRecording;
    state.isPlaying = status.isPlaying;
});

socket.on('data_update', ({ type, startAddress, values }) => {
    values.forEach((val, idx) => {
        state.registers[type][startAddress + idx] = val;
    });
});

// PLC模拟器事件
socket.on('plc_status_change', (status) => {
    state.plc.isRunning = status.isRunning;
    state.plc.port = status.port;
    state.plc.bindAddress = status.bindAddress || '0.0.0.0';
    state.plc.clientCount = status.clientCount;
    state.plc.clients = status.clients || [];
});

socket.on('plc_register_update', (data) => {
    // 触发刷新
    if (state.plc.onUpdate) {
        state.plc.onUpdate(data);
    }
});

socket.on('plc_log', (log) => {
    state.plc.logs.unshift(log);
    if (state.plc.logs.length > 100) {
        state.plc.logs.pop();
    }
});

// 写入模拟器事件
socket.on('writer_status_change', (status) => {
    state.writer.isConnected = status.isConnected;
    state.writer.host = status.host;
    state.writer.port = status.port;
    state.writer.unitId = status.unitId;
    state.writer.taskCount = status.taskCount;
    state.writer.runningTaskCount = status.runningTaskCount;
    state.writer.pidCount = status.pidCount;
    state.writer.runningPidCount = status.runningPidCount;
});

socket.on('writer_task_update', (task) => {
    const idx = state.writer.tasks.findIndex(t => t.id === task.id);
    if (idx >= 0) {
        state.writer.tasks[idx] = task;
    } else {
        state.writer.tasks.push(task);
    }
    if (state.writer.onTaskUpdate) {
        state.writer.onTaskUpdate(task);
    }
});

socket.on('writer_pid_update', (controller) => {
    const idx = state.writer.pidControllers.findIndex(c => c.id === controller.id);
    if (idx >= 0) {
        state.writer.pidControllers[idx] = controller;
    } else {
        state.writer.pidControllers.push(controller);
    }
    if (state.writer.onPIDUpdate) {
        state.writer.onPIDUpdate(controller);
    }
});

socket.on('writer_log', (log) => {
    state.writer.logs.unshift(log);
    if (state.writer.logs.length > 100) {
        state.writer.logs.pop();
    }
});

function updateState(data) {
    state.isConnected = data.status.isConnected;
    state.isRecording = data.status.isRecording;
    state.isPlaying = data.status.isPlaying;
    state.registers = data.registers;
    if (data.pollingInterval) state.polling.interval = data.pollingInterval;
    if (data.pollingRanges) state.polling.ranges = data.pollingRanges;
}

export const api = {
    // 主站功能
    connect: (host, port, unitId) => axios.post(`${API_URL}/modbus/connect`, { host, port, unitId }),
    disconnect: () => axios.post(`${API_URL}/modbus/disconnect`),
    writeRegister: (type, address, value, dataType) => axios.post(`${API_URL}/modbus/write`, { type, address, value, dataType }),
    startRecording: (scenarioName, ranges) => axios.post(`${API_URL}/record/start`, { scenarioName, ranges }),
    stopRecording: () => axios.post(`${API_URL}/record/stop`),
    startPlayback: (scenarioName) => axios.post(`${API_URL}/playback/start`, { scenarioName }),
    stopPlayback: () => axios.post(`${API_URL}/playback/stop`),
    getScenarios: () => axios.get(`${API_URL}/scenarios`),
    getScenarioData: (scenarioName) => axios.get(`${API_URL}/scenarios/${scenarioName}`),
    deleteScenario: (scenarioName) => axios.delete(`${API_URL}/scenarios/${scenarioName}`),
    setPollingRanges: (ranges, interval) => axios.post(`${API_URL}/config/polling`, { ranges, interval }),
    setPlaybackSettings: (loop, speed) => axios.post(`${API_URL}/playback/settings`, { loop, speed }),

    // PLC模拟器功能
    plc: {
        getStatus: () => axios.get(`${API_URL}/plc/status`),
        start: (port, bindAddress) => axios.post(`${API_URL}/plc/start`, { port, bindAddress }),
        stop: () => axios.post(`${API_URL}/plc/stop`),
        getRegisters: (type, start, count) => axios.get(`${API_URL}/plc/registers`, { params: { type, start, count } }),
        getAllRegisters: () => axios.get(`${API_URL}/plc/registers/all`),
        write: (type, address, value, dataType) => axios.post(`${API_URL}/plc/write`, { type, address, value, dataType }),
        writeBatch: (type, startAddress, values) => axios.post(`${API_URL}/plc/write/batch`, { type, startAddress, values }),
        getLogs: () => axios.get(`${API_URL}/plc/logs`)
    },

    // 网络配置功能
    network: {
        getInterfaces: () => axios.get(`${API_URL}/network/interfaces`),
        addIP: (interfaceName, ip, mask) => axios.post(`${API_URL}/network/add-ip`, { interfaceName, ip, mask }),
        removeIP: (interfaceName, ip) => axios.post(`${API_URL}/network/remove-ip`, { interfaceName, ip }),
        // Loopback Adapter 功能
        getLoopbackStatus: () => axios.get(`${API_URL}/network/loopback/status`),
        installLoopback: () => axios.post(`${API_URL}/network/loopback/install`),
        addLoopbackIP: (ip, mask) => axios.post(`${API_URL}/network/loopback/add-ip`, { ip, mask })
    },

    // 写入模拟器功能
    writer: {
        getStatus: () => axios.get(`${API_URL}/writer/status`),
        connect: (host, port, unitId) => axios.post(`${API_URL}/writer/connect`, { host, port, unitId }),
        disconnect: () => axios.post(`${API_URL}/writer/disconnect`),
        // 任务管理
        getTasks: () => axios.get(`${API_URL}/writer/tasks`),
        createTask: (config) => axios.post(`${API_URL}/writer/task`, config),
        createBatchTasks: (addresses, config) => axios.post(`${API_URL}/writer/tasks/batch`, { addresses, config }),
        updateTask: (id, config) => axios.put(`${API_URL}/writer/task/${id}`, config),
        deleteTask: (id) => axios.delete(`${API_URL}/writer/task/${id}`),
        startTask: (id) => axios.post(`${API_URL}/writer/task/${id}/start`),
        stopTask: (id) => axios.post(`${API_URL}/writer/task/${id}/stop`),
        startAllTasks: () => axios.post(`${API_URL}/writer/tasks/start-all`),
        stopAllTasks: () => axios.post(`${API_URL}/writer/tasks/stop-all`),
        // PID控制器
        getPIDControllers: () => axios.get(`${API_URL}/writer/pid`),
        createPIDController: (config) => axios.post(`${API_URL}/writer/pid`, config),
        updatePIDController: (id, config) => axios.put(`${API_URL}/writer/pid/${id}`, config),
        deletePIDController: (id) => axios.delete(`${API_URL}/writer/pid/${id}`),
        startPIDController: (id) => axios.post(`${API_URL}/writer/pid/${id}/start`),
        stopPIDController: (id) => axios.post(`${API_URL}/writer/pid/${id}/stop`),
        // 日志
        getLogs: () => axios.get(`${API_URL}/writer/logs`)
    }
};
