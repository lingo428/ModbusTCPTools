require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const os = require('os');
const { exec } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const modbusManager = require('./modbusManager');
const iotdbManager = require('./iotdbManager');
const plcSimulator = require('./plcSimulator');
const writeTaskManager = require('./writeTaskManager');

const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const LOCALHOST_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: CORS_ORIGIN,
        methods: ["GET", "POST"]
    }
});

app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json());

// 解析前端构建产物目录：优先 ../frontend/dist，其次已打包的 ../frontend（排除开发源码目录）
function resolveFrontendStaticDir(baseDir = __dirname) {
    const devDistDir = path.join(baseDir, '../frontend/dist');
    if (fs.existsSync(path.join(devDistDir, 'index.html'))) {
        return devDistDir;
    }

    const packagedDir = path.join(baseDir, '../frontend');
    const isDevSourceDir = fs.existsSync(path.join(packagedDir, 'package.json'));
    if (!isDevSourceDir && fs.existsSync(path.join(packagedDir, 'index.html'))) {
        return packagedDir;
    }

    return null;
}

// 限制系统级提权网络配置接口仅允许本机回环调用
function requireLocalhost(req, res, next) {
    const remoteAddress = req.socket?.remoteAddress || '';
    if (!LOCALHOST_ADDRESSES.has(remoteAddress)) {
        return res.status(403).json({
            success: false,
            error: 'Forbidden: network configuration endpoints are restricted to localhost'
        });
    }
    next();
}

// Serve static frontend build files
const frontendPath = resolveFrontendStaticDir();
if (frontendPath) {
    console.log('Serving frontend from:', frontendPath);
    app.use(express.static(frontendPath));
}

const PORT = process.env.PORT || 3000;

// Initialize Modules
modbusManager.init(io);
iotdbManager.init();
plcSimulator.init(io);
writeTaskManager.init(io);

// API Routes
app.get('/api/status', (req, res) => {
    res.json({
        status: 'running',
        modbus: modbusManager.getStatus(),
        iotdb: iotdbManager.getStatus(),
        plc: plcSimulator.getStatus(),
        writer: writeTaskManager.getStatus()
    });
});

app.post('/api/modbus/connect', async (req, res) => {
    try {
        const { host, port, unitId } = req.body;
        await modbusManager.connect(host, port, unitId);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/modbus/disconnect', async (req, res) => {
    try {
        await modbusManager.disconnect();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/modbus/write', async (req, res) => {
    try {
        const { type, address, value, dataType } = req.body;
        await modbusManager.writeRegister(type, address, value, dataType);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/modbus/config', (req, res) => {
    res.json(modbusManager.getPollingConfig());
});

// POST /api/modbus/config 和 /api/config/polling 统一指向同一处理函数
function handlePollingConfig(req, res) {
    try {
        const { ranges, interval } = req.body;
        modbusManager.setPollingConfig(ranges, interval);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
}
app.post('/api/modbus/config', handlePollingConfig);

// ============== Recording & Playback Routes ==============
app.post('/api/record/start', (req, res) => {
    try {
        const { scenarioName, ranges } = req.body;
        if (!scenarioName) return res.status(400).json({ success: false, error: 'Missing scenarioName' });
        modbusManager.startRecording(scenarioName, ranges);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/record/stop', (req, res) => {
    try {
        modbusManager.stopRecording();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/playback/start', async (req, res) => {
    try {
        const { scenarioName } = req.body;
        if (!scenarioName) return res.status(400).json({ success: false, error: 'Missing scenarioName' });
        await modbusManager.startPlayback(scenarioName);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/playback/stop', (req, res) => {
    try {
        modbusManager.stopPlayback();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/playback/settings', (req, res) => {
    try {
        const { loop, speed } = req.body;
        modbusManager.setPlaybackSettings(loop, speed);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/scenarios', async (req, res) => {
    try {
        const scenarios = await iotdbManager.getScenarios();
        res.json({ scenarios });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message, scenarios: [] });
    }
});

app.get('/api/scenarios/:name', async (req, res) => {
    try {
        const { name } = req.params;
        const data = await iotdbManager.getData(name);
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.delete('/api/scenarios/:name', async (req, res) => {
    try {
        const { name } = req.params;
        if (!name) return res.status(400).json({ success: false, error: 'Missing scenario name' });
        await iotdbManager.deleteScenario(name);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/config/polling', handlePollingConfig);

// PLC Simulator Routes
app.post('/api/plc/start', async (req, res) => {
    try {
        const { port = 502, bindAddress = '0.0.0.0' } = req.body;
        await plcSimulator.start(port, bindAddress);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/plc/stop', async (req, res) => {
    try {
        await plcSimulator.stop();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/plc/status', (req, res) => {
    res.json(plcSimulator.getStatus());
});

app.get('/api/plc/registers', (req, res) => {
    const { type, start, count } = req.query;
    const data = plcSimulator.getRegisters(type, parseInt(start) || 0, parseInt(count) || 100);
    res.json({ data });
});

// PLC write endpoint (used by frontend api.plc.write and /api/plc/registers POST)
function handlePlcWrite(req, res) {
    try {
        const { type, address, value, dataType } = req.body;
        plcSimulator.setRegister(type, address, value, dataType);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
}
app.post('/api/plc/registers', handlePlcWrite);
app.post('/api/plc/write', handlePlcWrite);

// PLC batch write endpoint (used by frontend api.plc.writeBatch)
app.post('/api/plc/write/batch', (req, res) => {
    try {
        const { type, startAddress, values } = req.body;
        plcSimulator.setMultipleRegisters(type, startAddress, values);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// PLC get all registers (used by frontend api.plc.getAllRegisters)
app.get('/api/plc/registers/all', (req, res) => {
    try {
        const data = plcSimulator.getAllRegisters();
        res.json(data);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/plc/logs', (req, res) => {
    res.json({ logs: plcSimulator.getLogs() });
});

// ============== Network Configuration API ==============

// 输入校验：防止命令注入
const IPV4_REGEX = /^(\d{1,3}\.){3}\d{1,3}$/;
const MASK_REGEX = /^(\d{1,3}\.){3}\d{1,3}$/;
// 接口名只允许字母、数字、空格、括号、连字符、下划线和中文
const IFACE_NAME_REGEX = /^[\w\s()\-\u4e00-\u9fff.]+$/;

function validateIPv4(ip) {
    if (!ip || !IPV4_REGEX.test(ip)) return false;
    return ip.split('.').every(octet => {
        const num = parseInt(octet);
        return num >= 0 && num <= 255;
    });
}

function validateInterfaceName(name) {
    return name && typeof name === 'string' && name.length <= 128 && IFACE_NAME_REGEX.test(name);
}

app.get('/api/network/interfaces', (req, res) => {
    try {
        const interfaces = os.networkInterfaces();
        const result = [{ name: 'All Interfaces (All)', address: '0.0.0.0' }];

        // Debug log
        console.log('[Network] Scanning interfaces...');

        for (const name in interfaces) {
            for (const iface of interfaces[name]) {
                if (iface.family === 'IPv4') {
                    // Fix: Ensure name is treated as UTF-8 string if possible, though Node usually handles this.
                    // On some Windows versions, interface names might correspond to "Ethernet 2" etc.
                    console.log(`  Found: ${name} -> ${iface.address}`);

                    result.push({
                        name: iface.internal ? `${name} (Loopback)` : name,
                        address: iface.address
                    });
                }
            }
        }
        res.json({ interfaces: result });
    } catch (error) {
        console.error('[Network] Error scanning interfaces:', error);
        res.status(500).json({ error: error.message, interfaces: [] });
    }
});

app.post('/api/network/add-ip', requireLocalhost, (req, res) => {
    const { interfaceName, ip, mask = '255.255.255.0' } = req.body;

    if (!interfaceName || !ip) {
        return res.status(400).json({ success: false, error: 'Missing params: interfaceName, ip' });
    }
    if (!validateInterfaceName(interfaceName)) {
        return res.status(400).json({ success: false, error: 'Invalid interface name' });
    }
    if (!validateIPv4(ip)) {
        return res.status(400).json({ success: false, error: 'Invalid IP address format' });
    }
    if (!validateIPv4(mask)) {
        return res.status(400).json({ success: false, error: 'Invalid subnet mask format' });
    }

    const command = `powershell -Command "Start-Process powershell -Verb RunAs -ArgumentList '-Command', 'netsh interface ip add address \\"${interfaceName}\\" ${ip} ${mask}'"`;

    exec(command, { encoding: 'utf8' }, (error, stdout, stderr) => {
        if (error) {
            return res.status(500).json({ success: false, error: error.message });
        }
        res.json({ success: true, message: `Requested to add ${ip} to ${interfaceName}` });
    });
});

app.post('/api/network/remove-ip', requireLocalhost, (req, res) => {
    const { interfaceName, ip } = req.body;

    if (!interfaceName || !ip) {
        return res.status(400).json({ success: false, error: 'Missing params: interfaceName, ip' });
    }
    if (!validateInterfaceName(interfaceName)) {
        return res.status(400).json({ success: false, error: 'Invalid interface name' });
    }
    if (!validateIPv4(ip)) {
        return res.status(400).json({ success: false, error: 'Invalid IP address format' });
    }

    const command = `powershell -Command "Start-Process powershell -Verb RunAs -ArgumentList '-Command', 'netsh interface ip delete address \\"${interfaceName}\\" ${ip}'"`;

    exec(command, { encoding: 'utf8' }, (error, stdout, stderr) => {
        if (error) {
            return res.status(500).json({ success: false, error: error.message });
        }
        res.json({ success: true, message: `Requested to remove ${ip} from ${interfaceName}` });
    });
});

// ============== Loopback Adapter API ==============
const LOOPBACK_ADAPTER_NAME = 'ModbusPLC Virtual Adapter';

app.get('/api/network/loopback/status', (req, res) => {
    const command = `powershell -Command "Get-NetAdapter | Where-Object { $_.Name -like '*Loopback*' -or $_.InterfaceDescription -like '*Loopback*' -or $_.InterfaceDescription -like '*KM-TEST*' } | Select-Object Name, Status, InterfaceDescription | ConvertTo-Json"`;

    exec(command, { encoding: 'utf8' }, (error, stdout, stderr) => {
        if (error) {
            return res.json({ exists: false, adapters: [], error: error.message });
        }

        try {
            let adapters = [];
            if (stdout.trim()) {
                const parsed = JSON.parse(stdout);
                adapters = Array.isArray(parsed) ? parsed : [parsed];
            }
            res.json({
                exists: adapters.length > 0,
                adapters,
                recommendedName: LOOPBACK_ADAPTER_NAME
            });
        } catch (e) {
            res.json({ exists: false, adapters: [], error: e.message });
        }
    });
});

app.post('/api/network/loopback/install', requireLocalhost, (req, res) => {
    const scriptPath = path.join(__dirname, '../scripts/install_loopback.ps1');

    // Manual instructions as fallback
    const manualInstructions = [
        '1. Press Win+X, select "Device Manager"',
        '2. Click menu "Action" -> "Add legacy hardware"',
        '3. Select "Install hardware that I manually select"',
        '4. Select "Network adapters"',
        '5. Manufacturer: Microsoft, Model: Microsoft KM-TEST Loopback Adapter',
        '6. Complete installation and refresh interface list'
    ];

    // Escape backslashes for the command string
    const escapedScriptPath = scriptPath.replace(/\\/g, '\\\\');
    const command = `powershell -Command "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-ExecutionPolicy Bypass -File \\"${escapedScriptPath}\\"'"`;

    exec(command, { encoding: 'utf8' }, (error, stdout, stderr) => {
        if (error) {
            console.error('Install Loopback error:', error);
            // If auto-install failed, return manual instructions
            return res.json({
                success: false,
                manualRequired: true,
                error: '自动启动安装脚本失败: ' + error.message,
                instructions: manualInstructions
            });
        }

        // Assume success if command launched
        res.json({
            success: true,
            manualRequired: false,
            message: '已启动安装脚本，请在弹出的窗口中确认安装结果'
        });
    });
});

app.post('/api/network/loopback/add-ip', requireLocalhost, (req, res) => {
    const { ip, mask = '255.255.255.0' } = req.body;

    if (!ip) {
        return res.status(400).json({ success: false, error: 'Missing param: ip' });
    }
    if (!validateIPv4(ip)) {
        return res.status(400).json({ success: false, error: 'Invalid IP address format' });
    }
    if (!validateIPv4(mask)) {
        return res.status(400).json({ success: false, error: 'Invalid subnet mask format' });
    }

    const findCmd = `powershell -Command "Get-NetAdapter | Where-Object { $_.InterfaceDescription -like '*Loopback*' -or $_.InterfaceDescription -like '*KM-TEST*' } | Select-Object -First 1 -ExpandProperty Name"`;

    exec(findCmd, { encoding: 'utf8' }, (findError, adapterName, findStderr) => {
        if (findError || !adapterName.trim()) {
            return res.status(400).json({
                success: false,
                error: 'No Loopback adapter found. Please install virtual adapter first.'
            });
        }

        const cleanAdapterName = adapterName.trim();
        if (!validateInterfaceName(cleanAdapterName)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid Loopback adapter name detected'
            });
        }
        console.log('Found Loopback adapter:', cleanAdapterName);

        const tempFileName = `add_ip_${crypto.randomUUID()}.ps1`;
        const scriptPath = path.join(os.tmpdir(), tempFileName);
        const scriptContent = `netsh interface ip add address "${cleanAdapterName}" ${ip} ${mask}\n`;

        fs.writeFileSync(scriptPath, scriptContent, 'utf8');

        const escapedScriptPath = scriptPath.replace(/\\/g, '\\\\');
        const addCmd = `powershell -Command "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-ExecutionPolicy Bypass -File \\"${escapedScriptPath}\\"'"`;

        exec(addCmd, { encoding: 'utf8' }, (addError, stdout, stderr) => {
            try { fs.unlinkSync(scriptPath); } catch (e) { }

            if (addError) {
                return res.status(500).json({ success: false, error: addError.message });
            }
            res.json({ success: true, message: `Requested to add ${ip} to ${cleanAdapterName}` });
        });
    });
});

const { validateTask, validatePID, validateConnection } = require('./validationMiddleware');

// ============== Write Task Manager API ==============
app.get('/api/writer/status', (req, res) => {
    res.json(writeTaskManager.getStatus());
});

app.post('/api/writer/connect', validateConnection, async (req, res) => {
    try {
        const { host, port, unitId } = req.body;
        await writeTaskManager.connect(host, port, unitId);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/writer/disconnect', async (req, res) => {
    try {
        await writeTaskManager.disconnect();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Get all tasks
app.get('/api/writer/tasks', (req, res) => {
    try {
        const tasks = writeTaskManager.getTasks();
        res.json({ tasks });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Create single task
app.post('/api/writer/task', validateTask, async (req, res) => {
    try {
        const task = req.body;
        const taskId = writeTaskManager.createTask(task);
        res.json({ success: true, taskId });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Create batch tasks
app.post('/api/writer/tasks/batch', async (req, res) => {
    try {
        const { addresses, config } = req.body;
        const taskIds = writeTaskManager.createBatchTasks(addresses, config);
        res.json({ success: true, taskIds });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Update task
app.put('/api/writer/task/:id', async (req, res) => {
    try {
        const { id } = req.params;
        writeTaskManager.updateTask(id, req.body);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Delete task (fixed: was using validatePID instead of no middleware for param routes)
app.delete('/api/writer/task/:id', async (req, res) => {
    try {
        const { id } = req.params;
        writeTaskManager.deleteTask(id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Start task
app.post('/api/writer/task/:id/start', async (req, res) => {
    try {
        const { id } = req.params;
        writeTaskManager.startTask(id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Stop task
app.post('/api/writer/task/:id/stop', async (req, res) => {
    try {
        const { id } = req.params;
        writeTaskManager.stopTask(id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Start all tasks (fixed path: was /api/writer/start-all, frontend uses /api/writer/tasks/start-all)
app.post('/api/writer/tasks/start-all', async (req, res) => {
    try {
        writeTaskManager.startAllTasks();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Stop all tasks (fixed path: was /api/writer/stop-all, frontend uses /api/writer/tasks/stop-all)
app.post('/api/writer/tasks/stop-all', async (req, res) => {
    try {
        writeTaskManager.stopAllTasks();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============== PID Controller API ==============
// Get all PID controllers
app.get('/api/writer/pid', (req, res) => {
    try {
        const controllers = writeTaskManager.getPIDControllers();
        res.json({ controllers });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Create PID controller
app.post('/api/writer/pid', validatePID, async (req, res) => {
    try {
        const id = writeTaskManager.createPIDController(req.body);
        res.json({ success: true, id });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Update PID controller
app.put('/api/writer/pid/:id', validatePID, async (req, res) => {
    try {
        const { id } = req.params;
        writeTaskManager.updatePIDController(id, req.body);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Delete PID controller
app.delete('/api/writer/pid/:id', async (req, res) => {
    try {
        const { id } = req.params;
        writeTaskManager.deletePIDController(id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Start PID controller
app.post('/api/writer/pid/:id/start', async (req, res) => {
    try {
        const { id } = req.params;
        writeTaskManager.startPIDController(id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Stop PID controller
app.post('/api/writer/pid/:id/stop', async (req, res) => {
    try {
        const { id } = req.params;
        writeTaskManager.stopPIDController(id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Writer logs
app.get('/api/writer/logs', (req, res) => {
    try {
        const logs = writeTaskManager.getLogs();
        res.json({ logs });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Socket.IO Connection Handler
io.on('connection', (socket) => {
    console.log('Frontend connected');

    // 发送当前状态给新连接的前端
    socket.emit('initial_state', modbusManager.getState());

    socket.on('disconnect', () => {
        console.log('Frontend disconnected');
    });
});

// Start Server when executed directly
if (require.main === module) {
    server.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
    });
}

module.exports = {
    app,
    server,
    io,
    requireLocalhost,
    resolveFrontendStaticDir
};
