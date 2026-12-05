// packages/hakeidecode/sipeed-slogic8u2-webusb/src/manifest.ts
var manifest = {
	schemaVersion: 1,
	apiVersion: 1,
	id: "driver.slogic8u2",
	name: "Sipeed SLogic8 U2",
	version: "1.0.0",
	kind: "driver",
	entry: "slogic8u2.js",
	workerEntry: "slogic8u2.js",
	inject: ["componentRegistry"],
	optional: [],
	provides: [],
	contracts: { componentRegistry: 1 },
	order: 30,
	description: "Native WebUSB capture for the Sipeed SLogic8 U2 logic analyzer."
};
// packages/hakeidecode/sipeed-slogic8u2-webusb/src/descriptor.ts
var USB_VID = 13727;
var USB_PIDS = [768, 12288];
var SAMPLE_RATES = [
	1e6,
	2e6,
	4e6,
	5e6,
	8e6,
	1e7,
	16e6,
	2e7,
	32e6,
	4e7,
	8e7,
	16e7
];
var CHUNK_SAMPLES = 1048576;
var DEFAULT_SAMPLE_COUNT = 4000000n;
function hardwareChannelsFor(channels) {
	return channels <= 2 ? 2 : channels <= 4 ? 4 : 8;
}
function ratesFor(channels) {
	const hw = hardwareChannelsFor(channels);
	const maximum = hw === 2 ? 16e7 : hw === 4 ? 8e7 : 4e7;
	return SAMPLE_RATES.filter((rate) => rate <= maximum);
}
function capabilities(channels = 8) {
	const rates = ratesFor(channels);
	return {
		sampleRate: {
			kind: "list",
			values: rates,
			default: rates.at(-1)
		},
		sampleCount: {
			kind: "range",
			min: 1n,
			max: (1n << 30n) - 1n,
			step: 1n,
			default: DEFAULT_SAMPLE_COUNT
		},
		logicChannels: {
			kind: "range",
			min: 1,
			max: 8,
			step: 1,
			default: 8
		},
		analogChannels: {
			kind: "range",
			min: 0,
			max: 0,
			step: 1,
			default: 0
		}
	};
}
var descriptor = {
	id: "slogic8u2",
	name: "Sipeed SLogic8 U2",
	capabilities: capabilities(),
	logicInputs: Array.from({ length: 8 }, (_, index) => ({
		index,
		name: `D${index}`
	})),
	options: []
};
// packages/hakeidecode/sipeed-slogic8u2-webusb/src/i18n.ts
var messages = {
	en: {
		"driver.slogic8u2.name": "Sipeed SLogic8 U2",
		"driver.slogic8u2.error.browser": "WebUSB requires Google Chrome on HTTPS or localhost",
		"driver.slogic8u2.error.unavailable": "No authorized Sipeed SLogic8 U2 device is connected",
		"driver.slogic8u2.error.ambiguous": "Multiple authorized Sipeed SLogic8 U2 devices found",
		"driver.slogic8u2.error.disconnected": "Connect the Sipeed SLogic8 U2 before capture",
		"driver.slogic8u2.error.channels": "Select 1 to 8 logic channels and 0 analog channels",
		"driver.slogic8u2.error.transfer": "USB transfer failed; capture stopped"
	},
	"zh-CN": {
		"driver.slogic8u2.name": "矽速 SLogic8 U2",
		"driver.slogic8u2.error.browser": "WebUSB 需要在 HTTPS 或 localhost 下使用谷歌浏览器",
		"driver.slogic8u2.error.unavailable": "未找到已授权并连接的 SLogic8 U2 设备",
		"driver.slogic8u2.error.ambiguous": "发现多个已授权的 SLogic8 U2 设备",
		"driver.slogic8u2.error.disconnected": "请先连接 SLogic8 U2 再开始采集",
		"driver.slogic8u2.error.channels": "请选择 1 到 8 个逻辑通道且不选择模拟通道",
		"driver.slogic8u2.error.transfer": "USB 传输失败，已停止采集"
	}
};
// packages/hakeidecode/sipeed-slogic8u2-webusb/src/ui.ts
async function authorize(_initialization) {
	const usb = globalThis.navigator?.usb;
	if (!usb) throw new Error("WebUSB is unavailable");
	const device = await usb.requestDevice({ filters: USB_PIDS.map((productId) => ({
		vendorId: USB_VID,
		productId
	})) });
	return {
		vendorId: device.vendorId,
		productId: device.productId,
		...device.serialNumber ? { serialNumber: device.serialNumber } : {}
	};
}
// packages/hakeidecode/sipeed-slogic8u2-webusb/src/component.ts
var component = {
	descriptor,
	messages,
	connection: {
		autoRestore: true,
		authorize
	}
};
// packages/hakeidecode/sipeed-slogic8u2-webusb/src/transport.ts
var INTERFACE = 0;
var ENDPOINT_IN = 1;
var CMD_START = 177;
var CONTROL_TIMEOUT_MS = 2e3;
var DRAIN_BYTES = 65536;
var DRAIN_TIMEOUT_MS = 12;
var DRAIN_READS = 32;
async function deadline(promise, ms, message) {
	let timer;
	try {
		return await Promise.race([promise, new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error(message)), ms);
		})]);
	} finally {
		clearTimeout(timer);
	}
}
var SlogicTransport = class {
	device;
	closed = false;
	closing = null;
	openOp = null;
	metrics = {
		reads: 0,
		receivedBytes: 0,
		maxReadMs: 0
	};
	constructor(device) {
		this.device = device;
	}
	async open() {
		const op = (async () => {
			await this.openHandle();
			await this.drain();
			if (this.closed) throw new Error("SLogic transport closed");
		})();
		this.openOp = op;
		try {
			await op;
		} finally {
			if (this.openOp === op) this.openOp = null;
		}
	}
	async probe() {
		const op = (async () => {
			await this.openHandle();
			if (this.closed) throw new Error("SLogic transport closed");
		})();
		this.openOp = op;
		try {
			await op;
		} finally {
			if (this.openOp === op) this.openOp = null;
			await this.closeHandle();
		}
	}
	read(length) {
		const started = performance.now();
		this.metrics.reads++;
		return this.device.transferIn(ENDPOINT_IN, length).then((result) => {
			this.metrics.maxReadMs = Math.max(this.metrics.maxReadMs, performance.now() - started);
			this.metrics.receivedBytes += result.data?.byteLength ?? 0;
			return {
				status: result.status,
				data: result.data
			};
		}, (error) => ({ error }));
	}
	async start(sampleRate, channels) {
		if (this.closed) throw new Error("SLogic transport closed");
		const mhz = sampleRate / 1e6;
		if (!Number.isInteger(mhz) || mhz < 1 || mhz > 65535 || !ratesFor(channels).includes(sampleRate)) throw new Error("Unsupported SLogic sampling mode");
		const command = Uint8Array.of(mhz & 255, mhz >>> 8, channels, 0);
		const result = await deadline(this.device.controlTransferOut({
			requestType: "vendor",
			recipient: "device",
			request: CMD_START,
			value: 0,
			index: 0
		}, command), CONTROL_TIMEOUT_MS, "SLogic capture command timed out");
		if (this.closed) throw new Error("SLogic transport closed");
		if (result.status !== "ok" || result.bytesWritten !== void 0 && result.bytesWritten !== command.length) throw new Error("SLogic rejected the capture command");
	}
	close() {
		this.closed = true;
		return this.closing ??= (async () => {
			await this.closeHandle();
			await this.openOp?.catch(() => {});
			await this.closeHandle();
		})();
	}
	async openHandle() {
		try {
			if (this.closed) throw new Error("SLogic transport closed");
			await this.device.open();
			if (this.closed) throw new Error("SLogic transport closed");
			if (!this.device.configuration) {
				const configuration = this.device.configurations?.find((item) => item.configurationValue === 1) ?? this.device.configurations?.[0];
				if (!configuration || !this.device.selectConfiguration) throw new Error("SLogic USB configuration is unavailable");
				await this.device.selectConfiguration(configuration.configurationValue);
				if (this.closed) throw new Error("SLogic transport closed");
			}
			const iface = this.device.configuration?.interfaces.find((item) => item.interfaceNumber === INTERFACE);
			const alternate = iface?.alternates.find((item) => item.alternateSetting === 0) ?? iface?.alternates[0];
			const endpoint = alternate?.endpoints.find((item) => item.endpointNumber === ENDPOINT_IN && item.direction === "in" && item.type === "bulk");
			if (!iface || !alternate || !endpoint) throw new Error("SLogic bulk IN endpoint 0x81 is unavailable");
			await this.device.claimInterface(INTERFACE);
			if (this.closed) throw new Error("SLogic transport closed");
			if (alternate.alternateSetting !== 0 && this.device.selectAlternateInterface) {
				await this.device.selectAlternateInterface(INTERFACE, alternate.alternateSetting);
				if (this.closed) throw new Error("SLogic transport closed");
			}
			if (this.device.clearHalt) {
				await this.device.clearHalt("in", ENDPOINT_IN).catch(() => {});
				if (this.closed) throw new Error("SLogic transport closed");
			}
		} catch (error) {
			await this.closeHandle();
			throw error;
		}
	}
	async closeHandle() {
		if (!this.device.opened) return;
		await this.device.close().catch(() => {});
	}
	async drain() {
		for (let read = 0; read < DRAIN_READS; read++) {
			if (this.closed) throw new Error("SLogic transport closed");
			const pending = this.device.transferIn(ENDPOINT_IN, DRAIN_BYTES);
			let timer;
			const result = await (async () => {
				try {
					return await Promise.race([pending.then((value) => ({
						status: value.status,
						data: value.data
					}), (error) => ({ error })), new Promise((resolve) => {
						timer = setTimeout(() => resolve("timeout"), DRAIN_TIMEOUT_MS);
					})]);
				} finally {
					clearTimeout(timer);
				}
			})();
			if (this.closed) {
				await pending.catch(() => {});
				throw new Error("SLogic transport closed");
			}
			if (result === "timeout") {
				await this.closeHandle();
				await pending.catch(() => {});
				if (this.closed) throw new Error("SLogic transport closed");
				await this.openHandle();
				return;
			}
			if ("error" in result) throw new Error("SLogic endpoint drain failed", { cause: result.error });
			if (result.status === "stall") {
				await this.device.clearHalt?.("in", ENDPOINT_IN).catch(() => {});
				return;
			}
			if (result.status !== "ok" || !result.data?.byteLength) return;
		}
	}
};
// packages/hakeidecode/sipeed-slogic8u2-webusb/src/index.ts
var TRANSFER_ALIGN = 32768;
var TRANSFER_MIN = 32768;
var TRANSFER_MAX = 2097152;
var MAX_RING_TRANSFERS = 16;
var MAX_EMPTY_READS = 16;
function normalizeSerial(value) {
	return value ? value : void 0;
}
function isSlogic(device) {
	return device.vendorId === 13727 && USB_PIDS.includes(device.productId);
}
function alignUp(bytes, align) {
	return Math.ceil(bytes / align) * align;
}
function transferBytes(sampleRate, hwChannels, needBytes) {
	const wireRate = sampleRate * hwChannels / 8;
	const target = Math.min(Math.max(alignUp(wireRate * .005, TRANSFER_ALIGN), TRANSFER_MIN), TRANSFER_MAX);
	const needed = Math.max(alignUp(needBytes, TRANSFER_ALIGN), TRANSFER_MIN);
	return Math.min(target, needed);
}
function unpackSamples(bytes, hwChannels, mask, byteOffset, sampleOffsetInByte, count, destination, destinationOffset) {
	if (hwChannels === 8) {
		if (mask === 255) {
			destination.set(bytes.subarray(byteOffset, byteOffset + count), destinationOffset);
			return;
		}
		for (let index = 0; index < count; index++) destination[destinationOffset + index] = bytes[byteOffset + index] & mask;
		return;
	}
	let src = byteOffset;
	let dst = destinationOffset;
	let remaining = count;
	if (hwChannels === 4) {
		if (sampleOffsetInByte === 1 && remaining > 0) {
			destination[dst++] = bytes[src++] >>> 4 & mask;
			remaining--;
		}
		while (remaining >= 2) {
			const value = bytes[src++];
			destination[dst++] = value & mask;
			destination[dst++] = value >>> 4 & mask;
			remaining -= 2;
		}
		if (remaining === 1) destination[dst] = bytes[src] & mask;
		return;
	}
	if (sampleOffsetInByte > 0 && remaining > 0) {
		const first = bytes[src++];
		for (let slot = sampleOffsetInByte; slot < 4 && remaining > 0; slot++) {
			destination[dst++] = first >>> slot * 2 & mask;
			remaining--;
		}
	}
	while (remaining >= 4) {
		const value = bytes[src++];
		destination[dst++] = value & mask;
		destination[dst++] = value >>> 2 & mask;
		destination[dst++] = value >>> 4 & mask;
		destination[dst++] = value >>> 6 & mask;
		remaining -= 4;
	}
	if (remaining > 0) {
		const tail = bytes[src];
		for (let slot = 0; slot < remaining; slot++) destination[dst++] = tail >>> slot * 2 & mask;
	}
}
var SlogicDevice = class {
	sdk;
	layout = "packed-logic";
	descriptor = descriptor;
	onConnectionChange = null;
	identity;
	api = null;
	restoring = false;
	autoRestore = true;
	disconnected = (event) => {
		const identity = this.identity;
		if (!identity) return;
		const device = event.device;
		const deviceSerial = normalizeSerial(device.serialNumber);
		if (device.vendorId === identity.vendorId && device.productId === identity.productId && (!identity.serialNumber || !deviceSerial || deviceSerial === identity.serialNumber)) {
			this.identity = void 0;
			this.onConnectionChange?.();
		}
	};
	constructor(sdk, initialization) {
		this.sdk = sdk;
		if (initialization && initialization.vendorId === 13727 && USB_PIDS.includes(initialization.productId ?? -1)) {
			const serialNumber = normalizeSerial(initialization.serialNumber);
			this.identity = {
				vendorId: initialization.vendorId,
				productId: initialization.productId,
				...serialNumber ? { serialNumber } : {}
			};
		}
	}
	get connected() {
		return !!this.identity;
	}
	get initialization() {
		return this.identity ? { ...this.identity } : void 0;
	}
	getCapabilities(configuration) {
		return capabilities(configuration.logicChannels || 8);
	}
	getAcquisitionDescription() {
		if (!this.identity) throw new this.sdk.ComponentError("driver.slogic8u2.error.disconnected");
		return {
			layout: "packed-logic",
			logicSampleBytes: 1,
			analogSampleBytes: 4,
			chunkSamples: CHUNK_SAMPLES
		};
	}
	async connect(initialization) {
		if (!await this.restore(initialization)) throw new this.sdk.ComponentError("driver.slogic8u2.error.unavailable");
	}
	async restore(initialization) {
		this.autoRestore = true;
		const saved = initialization && typeof initialization === "object" ? initialization : void 0;
		const api = this.usb();
		const devices = (await api.getDevices()).filter(isSlogic);
		if (!devices.length) {
			this.identity = void 0;
			this.onConnectionChange?.();
			return false;
		}
		const serial = normalizeSerial(saved?.serialNumber) ?? this.identity?.serialNumber;
		const productId = saved?.productId ?? this.identity?.productId;
		const productMatches = productId !== void 0 ? devices.filter((item) => item.productId === productId) : [];
		const device = (serial ? devices.find((item) => normalizeSerial(item.serialNumber) === serial) : void 0) ?? (productMatches.length === 1 ? productMatches[0] : void 0) ?? (devices.length === 1 ? devices[0] : void 0);
		if (!device) throw new this.sdk.ComponentError("driver.slogic8u2.error.ambiguous");
		const deviceSerial = normalizeSerial(device.serialNumber);
		if (this.identity && this.identity.vendorId === device.vendorId && this.identity.productId === device.productId && this.identity.serialNumber === deviceSerial) {
			this.attach(api);
			return true;
		}
		const transport = new SlogicTransport(device);
		try {
			await transport.probe();
		} finally {
			await transport.close();
		}
		this.identity = {
			vendorId: device.vendorId,
			productId: device.productId,
			...deviceSerial ? { serialNumber: deviceSerial } : {}
		};
		this.attach(api);
		this.onConnectionChange?.();
		return true;
	}
	async disconnect() {
		this.autoRestore = false;
		this.identity = void 0;
		this.api?.removeEventListener?.("disconnect", this.disconnected);
		this.api = null;
		this.onConnectionChange?.();
	}
	async refreshTransport() {
		if (this.restoring || !this.autoRestore) return;
		this.restoring = true;
		try {
			await this.restore();
		} catch (error) {
			this.identity = void 0;
			this.onConnectionChange?.();
			throw error;
		} finally {
			this.restoring = false;
		}
	}
	async *createPackedSource(configuration, context) {
		this.sdk.validateDeviceConfiguration(this, configuration);
		const logicChannels = configuration.logicChannels;
		if (!this.identity || !Number.isInteger(logicChannels) || logicChannels < 1 || logicChannels > 8 || this.sdk.deviceChannelIndices(configuration, "logic").length !== logicChannels || configuration.analogChannels !== 0) throw new this.sdk.ComponentError("driver.slogic8u2.error.channels");
		const hwChannels = hardwareChannelsFor(logicChannels);
		const total = this.sdk.sampleIndex(configuration.sampleCount);
		const transport = new SlogicTransport(await this.authorizedDevice());
		const capacity = Math.max(1, Math.min(context.chunkSamples ?? 1048576, CHUNK_SAMPLES));
		const needBytesBig = (total * BigInt(hwChannels) + 7n) / 8n;
		const needBytes = needBytesBig > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(needBytesBig);
		const readBytes = transferBytes(configuration.sampleRate, hwChannels, needBytes);
		const inflight = [];
		const abort = () => {
			transport.close();
		};
		let receivedBytes = 0;
		let emptyReads = 0;
		let lastTransferAt = 0;
		let produced = 0n;
		let startSample = 0n;
		let output = null;
		let used = 0;
		let firstFlushed = false;
		let progressStarted = 0;
		let progressReportedAt = 0;
		let progressReportedBytes = 0;
		let progressTimer;
		const reportProgress = (complete = false) => {
			if (!context.reportTransferProgress || !progressStarted) return;
			const now = complete && lastTransferAt ? lastTransferAt : performance.now();
			const elapsedMs = now - progressStarted;
			const interval = now - progressReportedAt;
			const averageBytesPerSecond = elapsedMs > 0 ? receivedBytes * 1e3 / elapsedMs : 0;
			const progress = {
				receivedBytes,
				elapsedMs,
				bytesPerSecond: complete || interval <= 0 ? averageBytesPerSecond : (receivedBytes - progressReportedBytes) * 1e3 / interval,
				averageBytesPerSecond,
				complete
			};
			progressReportedAt = now;
			progressReportedBytes = receivedBytes;
			context.reportTransferProgress(progress);
		};
		const reportDiagnostics = () => {
			context.reportDiagnostics?.({
				"usb.reads": transport.metrics.reads,
				"usb.receivedBytes": transport.metrics.receivedBytes,
				"usb.maxReadMs": transport.metrics.maxReadMs,
				"samples.produced": Number(produced)
			});
		};
		const acquireOutput = async () => {
			const buffer = await context.acquireBuffer();
			if (buffer.byteLength < capacity) throw new Error("Acquisition buffer is smaller than the declared chunk");
			output = new Uint8Array(buffer, 0, capacity);
			used = 0;
		};
		const flushChunk = () => {
			firstFlushed = true;
			const chunk = {
				format: "packed-logic",
				startSample,
				sampleRate: configuration.sampleRate,
				channelCount: logicChannels,
				length: used,
				encoding: "raw8",
				data: output.subarray(0, used)
			};
			startSample += BigInt(used);
			used = 0;
			output = null;
			reportDiagnostics();
			return chunk;
		};
		context.signal?.addEventListener("abort", abort, { once: true });
		try {
			await transport.open();
			context.signal?.throwIfAborted();
			const ring = Math.min(MAX_RING_TRANSFERS, Math.max(1, Math.ceil(needBytes / readBytes)));
			for (let index = 0; index < ring; index++) inflight.push(transport.read(readBytes));
			await transport.start(configuration.sampleRate, hwChannels);
			if (context.reportTransferProgress) {
				progressStarted = progressReportedAt = performance.now();
				progressTimer = setInterval(() => reportProgress(), 200);
			}
			const samplesPerByte = 8 / hwChannels;
			const mask = (1 << logicChannels) - 1;
			while (produced < total) {
				if (!inflight.length) inflight.push(transport.read(readBytes));
				const result = await inflight.shift();
				context.signal?.throwIfAborted();
				if (result.error || result.status !== "ok") throw new this.sdk.ComponentError("driver.slogic8u2.error.transfer");
				const byteLength = result.data?.byteLength ?? 0;
				if (!byteLength) {
					emptyReads++;
					if (emptyReads >= MAX_EMPTY_READS) throw new this.sdk.ComponentError("driver.slogic8u2.error.transfer");
					if (receivedBytes + inflight.length * readBytes < needBytes) inflight.push(transport.read(readBytes));
					continue;
				}
				emptyReads = 0;
				lastTransferAt = performance.now();
				receivedBytes += byteLength;
				if (receivedBytes + inflight.length * readBytes < needBytes) inflight.push(transport.read(readBytes));
				const bytes = new Uint8Array(result.data.buffer, result.data.byteOffset, byteLength);
				let byteOffset = 0;
				let sampleOffsetInByte = 0;
				while (byteOffset < bytes.length && produced < total) {
					if (!output) await acquireOutput();
					const availableSamples = (bytes.length - byteOffset) * samplesPerByte - sampleOffsetInByte;
					const remainingTotal = total - produced;
					const remainingCap = capacity - used;
					const maxNeeded = remainingTotal < BigInt(remainingCap) ? Number(remainingTotal) : remainingCap;
					const count = Math.min(availableSamples, maxNeeded);
					unpackSamples(bytes, hwChannels, mask, byteOffset, sampleOffsetInByte, count, output, used);
					const totalSub = sampleOffsetInByte + count;
					byteOffset += totalSub / samplesPerByte | 0;
					sampleOffsetInByte = totalSub % samplesPerByte;
					used += count;
					produced += BigInt(count);
					if (used === capacity) yield flushChunk();
				}
				if (!firstFlushed && used > 0) yield flushChunk();
			}
			if (used) yield flushChunk();
			reportDiagnostics();
		} finally {
			clearInterval(progressTimer);
			context.signal?.removeEventListener("abort", abort);
			reportProgress(true);
			await transport.close();
			await Promise.allSettled(inflight);
		}
	}
	usb() {
		const api = globalThis.navigator?.usb;
		if (!api) throw new this.sdk.ComponentError("driver.slogic8u2.error.browser");
		return api;
	}
	attach(api) {
		if (this.api === api) return;
		this.api?.removeEventListener?.("disconnect", this.disconnected);
		this.api = api;
		api.addEventListener?.("disconnect", this.disconnected);
	}
	async authorizedDevice() {
		if (!this.identity) throw new this.sdk.ComponentError("driver.slogic8u2.error.disconnected");
		const devices = (await this.usb().getDevices()).filter((device) => isSlogic(device) && device.vendorId === this.identity.vendorId && device.productId === this.identity.productId && (!this.identity.serialNumber || normalizeSerial(device.serialNumber) === this.identity.serialNumber));
		if (!devices.length) throw new this.sdk.ComponentError("driver.slogic8u2.error.unavailable");
		if (devices.length > 1) throw new this.sdk.ComponentError("driver.slogic8u2.error.ambiguous");
		return devices[0];
	}
};
function createWorker(sdk) {
	return {
		id: descriptor.id,
		createDevice: (initialization) => new SlogicDevice(sdk, initialization)
	};
}
export { component, createWorker, manifest };
