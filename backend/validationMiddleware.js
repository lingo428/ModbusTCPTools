/**
 * API 请求验证中间件
 */
const { validatePort, validateAddress, validateDataType, validateInterval, validateWriteMode, validateHost } = require('./modbusUtils');

function validateTask(req, res, next) {
    try {
        const { address, dataType, writeMode, interval, config } = req.body;

        if (address !== undefined) validateAddress(address);
        if (dataType !== undefined) validateDataType(dataType);
        if (writeMode !== undefined) validateWriteMode(writeMode);
        if (interval !== undefined) validateInterval(interval);

        next();
    } catch (e) {
        res.status(400).json({ success: false, error: e.message });
    }
}

function validatePID(req, res, next) {
    try {
        const { feedbackAddress, outputAddress, sampleTime } = req.body;

        if (feedbackAddress !== undefined) validateAddress(feedbackAddress);
        if (outputAddress !== undefined) validateAddress(outputAddress);
        if (sampleTime !== undefined) validateInterval(sampleTime, 10, 60000);

        next();
    } catch (e) {
        res.status(400).json({ success: false, error: e.message });
    }
}

function validateConnection(req, res, next) {
    try {
        const { host, port } = req.body;
        validateHost(host);
        validatePort(port);
        next();
    } catch (e) {
        res.status(400).json({ success: false, error: e.message });
    }
}

module.exports = {
    validateTask,
    validatePID,
    validateConnection
};
