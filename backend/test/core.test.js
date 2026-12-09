process.env.NODE_ENV = 'test';

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const modbusUtils = require('../modbusUtils');
const plcSimulator = require('../plcSimulator');
const modbusManager = require('../modbusManager');
const writeTaskManager = require('../writeTaskManager');
const {
    app,
    requireLocalhost,
    resolveFrontendStaticDir
} = require('../index');

function buildModbusFrame(transactionId, unitId, pduBytes) {
    const length = 1 + pduBytes.length;
    const frame = Buffer.alloc(6 + length);
    frame.writeUInt16BE(transactionId, 0);
    frame.writeUInt16BE(0, 2);
    frame.writeUInt16BE(length, 4);
    frame.writeUInt8(unitId, 6);
    Buffer.from(pduBytes).copy(frame, 7);
    return frame;
}

function httpRequest(port, reqPath, method = 'GET', body = null) {
    return new Promise((resolve, reject) => {
        const payload = body ? JSON.stringify(body) : null;
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                path: reqPath,
                method,
                headers: payload
                    ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
                    : {}
            },
            (res) => {
                let data = '';
                res.on('data', (chunk) => { data += chunk; });
                res.on('end', () => resolve({ status: res.statusCode, body: data }));
            }
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

after(() => {
    writeTaskManager.stopMainLoop();
});

describe('modbusUtils 数据转换与帧缓冲', () => {
    it('支持 Int16 / Int32 / Float32 往返转换', () => {
        const [negWord] = modbusUtils.valueToRegisters(-1234, 'Int16');
        assert.equal(modbusUtils.toInt16(negWord), -1234);

        const [i32High, i32Low] = modbusUtils.valueToRegisters(-100000, 'Int32');
        assert.equal(modbusUtils.toInt32(i32High, i32Low), -100000);

        const [fHigh, fLow] = modbusUtils.valueToRegisters(3.14159, 'Float32');
        assert.ok(Math.abs(modbusUtils.toFloat32(fHigh, fLow) - 3.14159) < 1e-4);
    });

    it('ModbusFrameBuffer 正确处理 TCP 粘包与拆包', () => {
        const frameBuffer = new modbusUtils.ModbusFrameBuffer();
        const frameA = buildModbusFrame(1, 1, [0x03, 0x00, 0x00, 0x00, 0x05]);
        const frameB = buildModbusFrame(2, 1, [0x06, 0x00, 0x01, 0x00, 0x2A]);

        // 粘包：一次推入两帧
        const combined = Buffer.concat([frameA, frameB]);
        const stickyFrames = frameBuffer.push(combined);
        assert.equal(stickyFrames.length, 2);
        assert.deepEqual(stickyFrames[0], frameA);
        assert.deepEqual(stickyFrames[1], frameB);

        // 拆包：一帧分三段推入
        assert.equal(frameBuffer.push(frameA.subarray(0, 4)).length, 0);
        assert.equal(frameBuffer.push(frameA.subarray(4, 9)).length, 0);
        const splitFrames = frameBuffer.push(frameA.subarray(9));
        assert.equal(splitFrames.length, 1);
        assert.deepEqual(splitFrames[0], frameA);
    });
});

describe('plcSimulator 寄存器读写与协议边界校验', () => {
    it('32 位类型写入末位地址时拒绝越界', () => {
        const lastAddress = plcSimulator.REGISTER_SIZE - 1;
        assert.throws(() => {
            plcSimulator.setRegister('holding', lastAddress, 1.5, 'Float32');
        }, /requires 2 contiguous registers/);

        assert.throws(() => {
            plcSimulator.setRegister('holding', lastAddress, 123456, 'Int32');
        }, /requires 2 contiguous registers/);
    });

    it('FC03/FC16/FC05 正常响应并拦截非法数量与截断帧', () => {
        // 合法 FC06 写入并 FC03 读回
        const writeReq = buildModbusFrame(10, 1, [0x06, 0x00, 0x05, 0x01, 0x2C]); // holding[5] = 300
        const writeResp = plcSimulator.handleModbusRequest(writeReq, 'test');
        assert.equal(writeResp.readUInt8(7), 0x06);

        const readReq = buildModbusFrame(11, 1, [0x03, 0x00, 0x05, 0x00, 0x01]);
        const readResp = plcSimulator.handleModbusRequest(readReq, 'test');
        assert.equal(readResp.readUInt8(7), 0x03);
        assert.equal(readResp.readUInt16BE(9), 300);

        // 非法 FC03 数量 (>125) -> 异常码 0x03
        const overReadReq = buildModbusFrame(12, 1, [0x03, 0x00, 0x00, 0x00, 0x7E]); // 126
        const overReadResp = plcSimulator.handleModbusRequest(overReadReq, 'test');
        assert.equal(overReadResp.readUInt8(7), 0x83);
        assert.equal(overReadResp.readUInt8(8), 0x03);

        // 截断 FC16 报文 -> 异常码 0x03（不抛 RangeError）
        const truncatedFc16 = buildModbusFrame(13, 1, [0x10, 0x00, 0x00, 0x00, 0x05, 0x0A, 0x00, 0x01]);
        const truncatedResp = plcSimulator.handleModbusRequest(truncatedFc16, 'test');
        assert.equal(truncatedResp.readUInt8(7), 0x90);
        assert.equal(truncatedResp.readUInt8(8), 0x03);

        // 非法 FC05 线圈值 -> 异常码 0x03
        const badCoilReq = buildModbusFrame(14, 1, [0x05, 0x00, 0x00, 0x12, 0x34]);
        const badCoilResp = plcSimulator.handleModbusRequest(badCoilReq, 'test');
        assert.equal(badCoilResp.readUInt8(7), 0x85);
        assert.equal(badCoilResp.readUInt8(8), 0x03);
    });
});

describe('modbusManager 轮询配置与回放合包分片', () => {
    it('setPollingConfig 与 getPollingConfig 返回真实配置', () => {
        const ranges = [{ type: 'coils', start: 10, count: 32 }];
        modbusManager.setPollingConfig(ranges, 500);
        const config = modbusManager.getPollingConfig();
        assert.deepEqual(config.ranges, ranges);
        assert.equal(config.interval, 500);
    });

    it('groupDataPoints 超过 FC16 上限 (123) 自动切分并去重同地址', () => {
        const points = [];
        for (let addr = 0; addr < 250; addr++) {
            points.push({ timestamp: 100, type: 'holding', address: addr, value: addr });
        }
        // 同时间桶内重复地址覆盖为新值
        points.push({ timestamp: 105, type: 'holding', address: 10, value: 9999 });

        const batches = modbusManager.groupDataPoints([...points]);
        assert.equal(batches.length, 1);
        const ops = batches[0].operations;
        assert.equal(ops.length, 3);
        assert.equal(ops[0].address, 0);
        assert.equal(ops[0].values.length, 123);
        assert.equal(ops[0].values[10], 9999);
        assert.equal(ops[1].address, 123);
        assert.equal(ops[1].values.length, 123);
        assert.equal(ops[2].address, 246);
        assert.equal(ops[2].values.length, 4);
    });
});

describe('writeTaskManager PID 与波形计算', () => {
    it('calculatePidStep 拦截 dt <= 0 并避免 ki = 0 累积积分', () => {
        const controller = {
            setpoint: 100,
            kp: 2,
            ki: 0,
            kd: 0.5,
            outputMin: 0,
            outputMax: 1000,
            integral: 0,
            lastError: 0,
            lastPV: 0,
            prevPV: undefined,
            lastOutput: 0,
            lastSampleTime: 1000
        };

        // dt === 0 应返回 null，不产生 NaN
        assert.equal(writeTaskManager.calculatePidStep(controller, 50, 1000), null);
        assert.equal(Number.isNaN(controller.lastOutput), false);

        // 正常采样一步 (dt = 0.5s, error = 50, P = 100, I = 0, D = 0)
        const out1 = writeTaskManager.calculatePidStep(controller, 50, 1500);
        assert.equal(out1, 100);
        assert.equal(controller.lastPV, 50);
        assert.equal(controller.prevPV, 50);
        assert.equal(controller.integral, 0);

        // 第二步 PV 上升到 60 (dt = 0.5s, error = 40, P = 80, dPV = 20, D = -10 => 70)
        const out2 = writeTaskManager.calculatePidStep(controller, 60, 2000);
        assert.equal(out2, 70);
        assert.equal(controller.lastPV, 60);
    });

    it('calculateTaskValue 正确计算方波与三角波', () => {
        const squareTask = {
            writeMode: 'square',
            value: 0,
            currentValue: 0,
            startTime: 0,
            config: { min: 10, max: 90, step: 1, period: 1000 }
        };
        assert.equal(writeTaskManager.calculateTaskValue(squareTask, 200), 90);
        assert.equal(writeTaskManager.calculateTaskValue(squareTask, 700), 10);

        const triTask = { ...squareTask, writeMode: 'triangle' };
        assert.equal(writeTaskManager.calculateTaskValue(triTask, 250), 50);
        assert.equal(writeTaskManager.calculateTaskValue(triTask, 500), 90);
        assert.equal(writeTaskManager.calculateTaskValue(triTask, 750), 50);
    });
});

describe('HTTP 路由与安全边界', () => {
    it('requireLocalhost 仅放行回环地址，拒绝远程局域网 IP', () => {
        const checkAddr = (addr) => {
            let statusCode = 200;
            let passed = false;
            requireLocalhost(
                { socket: { remoteAddress: addr } },
                { status(code) { statusCode = code; return { json() {} }; } },
                () => { passed = true; }
            );
            return { passed, statusCode };
        };

        assert.deepEqual(checkAddr('127.0.0.1'), { passed: true, statusCode: 200 });
        assert.deepEqual(checkAddr('::1'), { passed: true, statusCode: 200 });
        assert.deepEqual(checkAddr('::ffff:127.0.0.1'), { passed: true, statusCode: 200 });
        assert.deepEqual(checkAddr('192.168.1.50'), { passed: false, statusCode: 403 });
        assert.deepEqual(checkAddr('::ffff:10.0.0.8'), { passed: false, statusCode: 403 });
    });

    it('resolveFrontendStaticDir 绝不暴露含 package.json 的前端源码目录', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'modbus-static-test-'));
        try {
            const fakeBackend = path.join(tmpRoot, 'backend');
            const fakeFrontend = path.join(tmpRoot, 'frontend');
            fs.mkdirSync(fakeBackend);
            fs.mkdirSync(fakeFrontend);

            // 开发源码目录（有 index.html 和 package.json，无 dist）-> 应返回 null
            fs.writeFileSync(path.join(fakeFrontend, 'index.html'), '<html></html>');
            fs.writeFileSync(path.join(fakeFrontend, 'package.json'), '{}');
            assert.equal(resolveFrontendStaticDir(fakeBackend), null);

            // 存在 dist/index.html -> 应返回 dist 目录
            const fakeDist = path.join(fakeFrontend, 'dist');
            fs.mkdirSync(fakeDist);
            fs.writeFileSync(path.join(fakeDist, 'index.html'), '<html>dist</html>');
            assert.equal(resolveFrontendStaticDir(fakeBackend), fakeDist);

            // 打包目录（无 dist、无 package.json、只有 index.html）-> 应返回 frontend 目录
            fs.rmSync(fakeDist, { recursive: true, force: true });
            fs.unlinkSync(path.join(fakeFrontend, 'package.json'));
            assert.equal(resolveFrontendStaticDir(fakeBackend), fakeFrontend);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('GET /api/modbus/config 返回真实配置且不会通过静态服务泄露 .env', async () => {
        const testServer = http.createServer(app);
        await new Promise((resolve) => testServer.listen(0, '127.0.0.1', resolve));
        const { port } = testServer.address();

        try {
            const setRes = await httpRequest(port, '/api/modbus/config', 'POST', {
                ranges: [{ type: 'input', start: 5, count: 20 }],
                interval: 350
            });
            assert.equal(setRes.status, 200);

            const getRes = await httpRequest(port, '/api/modbus/config');
            assert.equal(getRes.status, 200);
            const parsed = JSON.parse(getRes.body);
            assert.deepEqual(parsed.ranges, [{ type: 'input', start: 5, count: 20 }]);
            assert.equal(parsed.interval, 350);

            const envLeakRes = await httpRequest(port, '/.env');
            assert.equal(envLeakRes.status, 404);

            const pkgLeakRes = await httpRequest(port, '/package.json');
            assert.equal(pkgLeakRes.status, 404);
        } finally {
            await new Promise((resolve) => testServer.close(resolve));
        }
    });
});
