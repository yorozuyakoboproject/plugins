// packages/hakeidecode/sipeed-slogic8u2-webusb/src/manifest.ts
var manifest = {
	schemaVersion: 1,
	apiVersion: 1,
	id: "driver.slogic8u2",
	name: "Sipeed SLogic8 U2",
	version: "1.1.7",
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
var CONTROL_TIMEOUT_MS = 5500;
var STOP_SETTLE_MS = 20;
var DRAIN_BYTES = 65536;
var DRAIN_TIMEOUT_MS = 15;
var DRAIN_MAX_READS = 32;
var DRAIN_GAP_READS = 8;
var DRAIN_GAP_MS = 15;
var OPEN_RETRIES = 6;
var OPEN_RETRY_MS = 35;
var MAX_EMPTY_READS = 16;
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
function delay(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
function hasBulkInEndpoint(device) {
	const configs = device.configurations ?? (device.configuration ? [device.configuration] : []);
	if (!configs.length) return true;
	for (const config of configs) {
		const iface = config.interfaces.find((item) => item.interfaceNumber === INTERFACE);
		if (!iface) continue;
		for (const alt of iface.alternates) if (alt.endpoints.some((ep) => ep.endpointNumber === ENDPOINT_IN && ep.direction === "in" && ep.type === "bulk")) return true;
	}
	return false;
}
var SlogicTransport = class {
	device;
	closed = false;
	cancelled = false;
	closing = null;
	openOp = null;
	started = false;
	streamActive = false;
	streamReadBytes = 0;
	streamRingDepth = 0;
	streamMaxQueuedBytes = 0;
	streamTotalBytes = void 0;
	submittedBytes = 0;
	inflightCount = 0;
	emptyReads = 0;
	inflight = /* @__PURE__ */ new Set();
	queued = [];
	queuedBytes = 0;
	streamError = null;
	waiter = null;
	cancelWake = null;
	lastTransferAt = 0;
	metrics = {
		reads: 0,
		receivedBytes: 0,
		maxReadMs: 0,
		maxQueuedBytes: 0
	};
	constructor(device) {
		this.device = device;
	}
	async open(options) {
		const shouldDrain = options?.drain ?? true;
		const op = (async () => {
			await this.openHandleWithRetry(false);
			if (this.closed || this.cancelled) throw new Error("SLogic transport closed");
			if (shouldDrain) {
				await this.drainEp({
					reopenAfterTimeout: true,
					abortOnCancel: true
				});
				if (this.closed || this.cancelled) throw new Error("SLogic transport closed");
			}
			if (this.device.clearHalt) {
				await this.device.clearHalt("in", ENDPOINT_IN).catch(() => {});
				if (this.closed || this.cancelled) throw new Error("SLogic transport closed");
			}
		})();
		this.openOp = op;
		try {
			await op;
		} finally {
			if (this.openOp === op) this.openOp = null;
		}
	}
	primeStream(config) {
		if (this.closed || this.cancelled) throw new Error("SLogic transport closed");
		this.streamActive = true;
		this.streamReadBytes = config.readBytes;
		this.streamRingDepth = config.ringDepth;
		this.streamMaxQueuedBytes = config.maxQueuedBytes;
		this.streamTotalBytes = config.totalBytes;
		this.submittedBytes = 0;
		this.emptyReads = 0;
		this.streamError = null;
		this.queued.length = 0;
		this.queuedBytes = 0;
		this.pump();
	}
	cancel() {
		this.cancelled = true;
		this.streamActive = false;
		this.wake();
		const cancelWake = this.cancelWake;
		if (cancelWake) {
			this.cancelWake = null;
			cancelWake();
		}
	}
	async nextChunk(signal) {
		while (true) {
			signal?.throwIfAborted();
			if (this.queued.length > 0) {
				const chunk = this.queued.shift();
				this.queuedBytes -= chunk.byteLength;
				if (this.streamActive && !this.closed && !this.cancelled) this.pump();
				return chunk;
			}
			if (this.streamError) throw this.streamError;
			if (!this.streamActive || this.closed || this.cancelled) return null;
			await new Promise((resolve) => {
				this.waiter = resolve;
			});
		}
	}
	async start(sampleRate, channels) {
		if (this.closed || this.cancelled) throw new Error("SLogic transport closed");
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
		if (result.status !== "ok" || result.bytesWritten !== void 0 && result.bytesWritten !== command.length) throw new Error("SLogic rejected the capture command");
		this.started = true;
		if (this.closed || this.cancelled) throw new Error("SLogic transport closed");
	}
	close() {
		this.closed = true;
		this.streamActive = false;
		this.wake();
		const cancelWake = this.cancelWake;
		if (cancelWake) {
			this.cancelWake = null;
			cancelWake();
		}
		return this.closing ??= (async () => {
			await this.openOp?.catch(() => {});
			let drained = false;
			if (this.started) {
				if (!this.cancelled && this.inflight.size > 0) await Promise.race([Promise.allSettled([...this.inflight]), delay(STOP_SETTLE_MS)]);
				if (this.inflight.size > 0) {
					await this.closeHandle();
					await Promise.allSettled([...this.inflight]);
					try {
						await this.openHandleWithRetry(true);
					} catch {
						this.queued.length = 0;
						this.queuedBytes = 0;
						return false;
					}
				}
				if (this.device.opened) drained = await this.drainEp({
					reopenAfterTimeout: false,
					abortOnCancel: false
				});
			}
			await this.closeHandle();
			await Promise.allSettled([...this.inflight]);
			this.queued.length = 0;
			this.queuedBytes = 0;
			return drained;
		})();
	}
	wake() {
		const resolve = this.waiter;
		if (!resolve) return;
		this.waiter = null;
		resolve();
	}
	pump() {
		while (this.streamActive && !this.closed && !this.cancelled && this.inflightCount < this.streamRingDepth && this.queuedBytes < this.streamMaxQueuedBytes && (this.streamTotalBytes === void 0 || this.submittedBytes < this.streamTotalBytes)) {
			const len = this.streamReadBytes;
			this.inflightCount++;
			if (this.streamTotalBytes !== void 0) this.submittedBytes += len;
			this.metrics.reads++;
			const started = performance.now();
			const request = this.device.transferIn(ENDPOINT_IN, len).then((result) => {
				this.inflight.delete(request);
				this.inflightCount--;
				const elapsed = performance.now() - started;
				if (elapsed > this.metrics.maxReadMs) this.metrics.maxReadMs = elapsed;
				if (!this.streamActive || this.closed || this.cancelled) return;
				if (result.status !== "ok") {
					this.streamError = /* @__PURE__ */ new Error(`SLogic USB transfer failed: ${result.status}`);
					this.streamActive = false;
					this.wake();
					return;
				}
				const data = result.data;
				const byteLength = data?.byteLength ?? 0;
				if (!byteLength) {
					this.emptyReads++;
					if (this.emptyReads >= MAX_EMPTY_READS) {
						this.streamError = /* @__PURE__ */ new Error("SLogic USB returned empty transfers");
						this.streamActive = false;
						this.wake();
						return;
					}
					if (this.streamTotalBytes !== void 0) this.submittedBytes -= len;
					this.pump();
					return;
				}
				this.emptyReads = 0;
				this.metrics.receivedBytes += byteLength;
				this.lastTransferAt = performance.now();
				if (this.streamTotalBytes !== void 0 && byteLength < len) this.submittedBytes -= len - byteLength;
				const bytes = new Uint8Array(data.buffer, data.byteOffset, byteLength);
				this.queued.push(bytes);
				this.queuedBytes += byteLength;
				if (this.queuedBytes > this.metrics.maxQueuedBytes) this.metrics.maxQueuedBytes = this.queuedBytes;
				this.pump();
				this.wake();
			}, (error) => {
				this.inflight.delete(request);
				this.inflightCount--;
				if (!this.streamActive || this.closed || this.cancelled) return;
				this.streamError = error;
				this.streamActive = false;
				this.wake();
			});
			this.inflight.add(request);
		}
	}
	async drainEp(options) {
		let consecutiveFull = 0;
		for (let read = 0; read < DRAIN_MAX_READS; read++) {
			if (options.abortOnCancel && (this.closed || this.cancelled)) throw new Error("SLogic transport closed");
			const pending = this.device.transferIn(ENDPOINT_IN, DRAIN_BYTES);
			let timer;
			const result = await (async () => {
				try {
					const racers = [pending.then((value) => ({
						kind: "ok",
						status: value.status,
						byteLength: value.data?.byteLength ?? 0
					}), (error) => ({
						kind: "error",
						error
					})), new Promise((resolve) => {
						timer = setTimeout(() => resolve({ kind: "timeout" }), DRAIN_TIMEOUT_MS);
					})];
					if (options.abortOnCancel) racers.push(new Promise((resolve) => {
						if (this.closed || this.cancelled) {
							resolve({ kind: "cancelled" });
							return;
						}
						this.cancelWake = () => resolve({ kind: "cancelled" });
					}));
					return await Promise.race(racers);
				} finally {
					clearTimeout(timer);
					this.cancelWake = null;
				}
			})();
			if (result.kind === "cancelled") {
				await this.closeHandle();
				await pending.catch(() => {});
				throw new Error("SLogic transport closed");
			}
			if (result.kind === "timeout") {
				await this.closeHandle();
				await pending.catch(() => {});
				if (options.abortOnCancel && (this.closed || this.cancelled)) throw new Error("SLogic transport closed");
				if (options.reopenAfterTimeout) await this.openHandleWithRetry(false);
				return true;
			}
			if (result.kind === "error") {
				if (options.abortOnCancel) throw new Error("SLogic endpoint drain failed", { cause: result.error });
				return false;
			}
			if (result.status === "stall") {
				await this.device.clearHalt?.("in", ENDPOINT_IN).catch(() => {});
				return true;
			}
			if (result.status !== "ok" || result.byteLength === 0 || result.byteLength < DRAIN_BYTES) return true;
			consecutiveFull++;
			if (consecutiveFull >= DRAIN_GAP_READS) {
				consecutiveFull = 0;
				await delay(DRAIN_GAP_MS);
			}
		}
		return false;
	}
	async openHandleWithRetry(ignoreClosed) {
		let lastError;
		for (let attempt = 0; attempt < OPEN_RETRIES; attempt++) {
			if (!ignoreClosed && (this.closed || this.cancelled)) throw new Error("SLogic transport closed");
			try {
				await this.openHandle(ignoreClosed);
				return;
			} catch (error) {
				lastError = error;
				if (!ignoreClosed && (this.closed || this.cancelled) || attempt + 1 >= OPEN_RETRIES) throw error;
				await delay(OPEN_RETRY_MS);
			}
		}
		throw lastError;
	}
	async openHandle(ignoreClosed) {
		const checkAborted = () => {
			if (!ignoreClosed && (this.closed || this.cancelled)) throw new Error("SLogic transport closed");
		};
		try {
			checkAborted();
			if (!this.device.opened) await this.device.open();
			checkAborted();
			if (!this.device.configuration) {
				const configuration = this.device.configurations?.find((item) => item.configurationValue === 1) ?? this.device.configurations?.[0];
				if (!configuration || !this.device.selectConfiguration) throw new Error("SLogic USB configuration is unavailable");
				await this.device.selectConfiguration(configuration.configurationValue);
				checkAborted();
			}
			const iface = this.device.configuration?.interfaces.find((item) => item.interfaceNumber === INTERFACE);
			const alternate = iface?.alternates.find((item) => item.alternateSetting === 0) ?? iface?.alternates[0];
			const endpoint = alternate?.endpoints.find((item) => item.endpointNumber === ENDPOINT_IN && item.direction === "in" && item.type === "bulk");
			if (!iface || !alternate || !endpoint) throw new Error("SLogic bulk IN endpoint 0x81 is unavailable");
			await this.device.claimInterface(INTERFACE);
			checkAborted();
			if (alternate.alternateSetting !== 0 && this.device.selectAlternateInterface) {
				await this.device.selectAlternateInterface(INTERFACE, alternate.alternateSetting);
				checkAborted();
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
};
// packages/hakeidecode/sipeed-slogic8u2-webusb/src/index.ts
var TRANSFER_ALIGN = 16384;
var TRANSFER_MIN = 16384;
var TRANSFER_MAX = 262144;
var MAX_RING_TRANSFERS = 16;
var TARGET_INFLIGHT_SECONDS = .1;
var MAX_QUEUED_BYTES = 67108864;
var IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
var lut4Cache = /* @__PURE__ */ new Map();
var lut2Cache = /* @__PURE__ */ new Map();
function getLut4(mask) {
	let table = lut4Cache.get(mask);
	if (table) return table;
	table = /* @__PURE__ */ new Uint16Array(256);
	for (let b = 0; b < 256; b++) table[b] = b & mask | (b >>> 4 & mask) << 8;
	lut4Cache.set(mask, table);
	return table;
}
function getLut2(mask) {
	let table = lut2Cache.get(mask);
	if (table) return table;
	table = /* @__PURE__ */ new Uint32Array(256);
	for (let b = 0; b < 256; b++) table[b] = (b & mask | (b >>> 2 & mask) << 8 | (b >>> 4 & mask) << 16 | (b >>> 6 & mask) << 24) >>> 0;
	lut2Cache.set(mask, table);
	return table;
}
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
	const target = Math.min(Math.max(alignUp(wireRate * .0064, TRANSFER_ALIGN), TRANSFER_MIN), TRANSFER_MAX);
	if (needBytes === void 0) return target;
	const needed = Math.max(alignUp(needBytes, TRANSFER_ALIGN), TRANSFER_MIN);
	return Math.min(target, needed);
}
function streamRingDepth(sampleRate, hwChannels, readBytes, needBytes) {
	const wireRate = sampleRate * hwChannels / 8;
	const targetByTime = Math.max(4, Math.min(MAX_RING_TRANSFERS, Math.ceil(wireRate * TARGET_INFLIGHT_SECONDS / readBytes)));
	if (needBytes === void 0) return targetByTime;
	return Math.min(targetByTime, Math.max(2, Math.ceil(needBytes / readBytes)));
}
function unpackSamples(bytes, hwChannels, mask, byteOffset, sampleOffsetInByte, count, destination, destinationOffset) {
	if (hwChannels === 8) {
		if (mask === 255) {
			destination.set(bytes.subarray(byteOffset, byteOffset + count), destinationOffset);
			return;
		}
		let src = byteOffset;
		let dst = destinationOffset;
		let remaining = count;
		if (IS_LITTLE_ENDIAN && remaining >= 16 && (bytes.byteOffset + src & 3) === 0 && (destination.byteOffset + dst & 3) === 0) {
			const wordCount = remaining >>> 2;
			const srcWords = new Uint32Array(bytes.buffer, bytes.byteOffset + src, wordCount);
			const dstWords = new Uint32Array(destination.buffer, destination.byteOffset + dst, wordCount);
			const mask4 = mask * 16843009 >>> 0;
			let w = 0;
			const unrollEnd = wordCount - 3;
			while (w < unrollEnd) {
				dstWords[w] = srcWords[w] & mask4;
				dstWords[w + 1] = srcWords[w + 1] & mask4;
				dstWords[w + 2] = srcWords[w + 2] & mask4;
				dstWords[w + 3] = srcWords[w + 3] & mask4;
				w += 4;
			}
			while (w < wordCount) {
				dstWords[w] = srcWords[w] & mask4;
				w++;
			}
			const done = wordCount << 2;
			src += done;
			dst += done;
			remaining -= done;
		}
		while (remaining > 0) {
			destination[dst++] = bytes[src++] & mask;
			remaining--;
		}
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
		if (IS_LITTLE_ENDIAN && remaining >= 16) {
			const lut = getLut4(mask);
			if ((destination.byteOffset + dst & 3) === 2) {
				const value = bytes[src++];
				destination[dst++] = value & mask;
				destination[dst++] = value >>> 4 & mask;
				remaining -= 2;
			}
			if ((destination.byteOffset + dst & 3) === 0 && remaining >= 4) {
				const wordCount = remaining >>> 2;
				const dstWords = new Uint32Array(destination.buffer, destination.byteOffset + dst, wordCount);
				let w = 0;
				const unrollEnd = wordCount - 3;
				while (w < unrollEnd) {
					dstWords[w] = lut[bytes[src]] | lut[bytes[src + 1]] << 16;
					dstWords[w + 1] = lut[bytes[src + 2]] | lut[bytes[src + 3]] << 16;
					dstWords[w + 2] = lut[bytes[src + 4]] | lut[bytes[src + 5]] << 16;
					dstWords[w + 3] = lut[bytes[src + 6]] | lut[bytes[src + 7]] << 16;
					src += 8;
					w += 4;
				}
				while (w < wordCount) {
					dstWords[w++] = lut[bytes[src]] | lut[bytes[src + 1]] << 16;
					src += 2;
				}
				const done = wordCount << 2;
				dst += done;
				remaining -= done;
			}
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
	if (IS_LITTLE_ENDIAN && remaining >= 16 && (destination.byteOffset + dst & 3) === 0) {
		const lut = getLut2(mask);
		const wordCount = remaining >>> 2;
		const dstWords = new Uint32Array(destination.buffer, destination.byteOffset + dst, wordCount);
		let w = 0;
		const unrollEnd = wordCount - 3;
		while (w < unrollEnd) {
			dstWords[w] = lut[bytes[src]];
			dstWords[w + 1] = lut[bytes[src + 1]];
			dstWords[w + 2] = lut[bytes[src + 2]];
			dstWords[w + 3] = lut[bytes[src + 3]];
			src += 4;
			w += 4;
		}
		while (w < wordCount) dstWords[w++] = lut[bytes[src++]];
		const done = wordCount << 2;
		dst += done;
		remaining -= done;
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
	cachedDevice = null;
	api = null;
	restoring = false;
	autoRestore = true;
	needsDrain = true;
	activeClose = null;
	disconnected = (event) => {
		const identity = this.identity;
		if (!identity) return;
		const device = event.device;
		const deviceSerial = normalizeSerial(device.serialNumber);
		if (device.vendorId === identity.vendorId && device.productId === identity.productId && (!identity.serialNumber || !deviceSerial || deviceSerial === identity.serialNumber)) {
			this.identity = void 0;
			this.cachedDevice = null;
			this.needsDrain = true;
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
			this.cachedDevice = null;
			this.needsDrain = true;
			this.onConnectionChange?.();
			return false;
		}
		const serial = normalizeSerial(saved?.serialNumber) ?? this.identity?.serialNumber;
		const productId = saved?.productId ?? this.identity?.productId;
		const productMatches = productId !== void 0 ? devices.filter((item) => item.productId === productId) : [];
		const device = (serial ? devices.find((item) => normalizeSerial(item.serialNumber) === serial) : void 0) ?? (productMatches.length === 1 ? productMatches[0] : void 0) ?? (devices.length === 1 ? devices[0] : void 0);
		if (!device) throw new this.sdk.ComponentError("driver.slogic8u2.error.ambiguous");
		const deviceSerial = normalizeSerial(device.serialNumber);
		this.cachedDevice = device;
		if (this.identity && this.identity.vendorId === device.vendorId && this.identity.productId === device.productId && this.identity.serialNumber === deviceSerial) {
			this.attach(api);
			return true;
		}
		if (!hasBulkInEndpoint(device)) throw new this.sdk.ComponentError("driver.slogic8u2.error.unavailable");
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
		this.needsDrain = true;
		this.identity = void 0;
		this.cachedDevice = null;
		this.api?.removeEventListener?.("disconnect", this.disconnected);
		this.api = null;
		this.onConnectionChange?.();
	}
	async refreshTransport() {
		if (this.restoring || !this.autoRestore) return;
		this.restoring = true;
		try {
			await this.restore();
		} finally {
			this.restoring = false;
		}
	}
	async *createPackedSource(configuration, context) {
		this.sdk.validateDeviceConfiguration(this, configuration);
		const logicChannels = configuration.logicChannels;
		if (!this.identity || !Number.isInteger(logicChannels) || logicChannels < 1 || logicChannels > 8 || this.sdk.deviceChannelIndices(configuration, "logic").length !== logicChannels || configuration.analogChannels !== 0) throw new this.sdk.ComponentError("driver.slogic8u2.error.channels");
		const continuous = context.mode === "continuous";
		const hwChannels = hardwareChannelsFor(logicChannels);
		const total = continuous ? null : this.sdk.sampleIndex(configuration.sampleCount);
		const transport = new SlogicTransport(await this.authorizedDevice());
		const capacity = Math.max(1, Math.min(context.chunkSamples ?? 1048576, CHUNK_SAMPLES));
		let needBytes;
		if (total !== null) {
			const needBytesBig = (total * BigInt(hwChannels) + 7n) / 8n;
			needBytes = needBytesBig > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(needBytesBig);
		}
		const readBytes = transferBytes(configuration.sampleRate, hwChannels, needBytes);
		const streamConfig = {
			readBytes,
			ringDepth: streamRingDepth(configuration.sampleRate, hwChannels, readBytes, needBytes),
			maxQueuedBytes: MAX_QUEUED_BYTES,
			...needBytes !== void 0 ? { totalBytes: needBytes } : {}
		};
		const abort = () => {
			transport.cancel();
		};
		let produced = 0n;
		let startSample = 0n;
		let output = null;
		let used = 0;
		let firstFlushed = false;
		let firstProgressReported = false;
		let progressStarted = 0;
		let progressReportedAt = 0;
		let progressReportedBytes = 0;
		let progressTimer;
		const reportProgress = (complete = false) => {
			if (!context.reportTransferProgress || !progressStarted) return;
			const receivedBytes = transport.metrics.receivedBytes;
			const now = complete && transport.lastTransferAt ? transport.lastTransferAt : performance.now();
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
				"usb.maxQueuedBytes": transport.metrics.maxQueuedBytes,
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
			if (!firstProgressReported && progressStarted && transport.metrics.receivedBytes > 0) {
				if (performance.now() - progressStarted >= 15) {
					firstProgressReported = true;
					reportProgress();
				}
			}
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
		let closedTransport = false;
		const finishTransport = () => {
			if (closedTransport) return this.activeClose ?? Promise.resolve();
			closedTransport = true;
			const op = transport.close().then((drained) => {
				if (drained) this.needsDrain = false;
			}).catch(() => {});
			this.activeClose = op.finally(() => {
				if (this.activeClose === op) this.activeClose = null;
			});
			return this.activeClose;
		};
		try {
			await this.activeClose?.catch(() => {});
			context.signal?.throwIfAborted();
			const shouldDrain = this.needsDrain;
			this.needsDrain = true;
			await transport.open({ drain: shouldDrain });
			context.signal?.throwIfAborted();
			transport.primeStream(streamConfig);
			await transport.start(configuration.sampleRate, hwChannels);
			if (context.reportTransferProgress) {
				progressStarted = progressReportedAt = performance.now();
				progressTimer = setInterval(() => reportProgress(), 200);
			}
			const samplesPerByte = 8 / hwChannels;
			const mask = (1 << logicChannels) - 1;
			while (total === null || produced < total) {
				let bytes;
				try {
					bytes = await transport.nextChunk(context.signal);
				} catch (error) {
					if (context.signal?.aborted) throw error;
					throw new this.sdk.ComponentError("driver.slogic8u2.error.transfer");
				}
				if (!bytes) {
					if (context.signal?.aborted) context.signal.throwIfAborted();
					throw new this.sdk.ComponentError("driver.slogic8u2.error.transfer");
				}
				let byteOffset = 0;
				let sampleOffsetInByte = 0;
				while (byteOffset < bytes.length && (total === null || produced < total)) {
					if (!output) await acquireOutput();
					const availableSamples = (bytes.length - byteOffset) * samplesPerByte - sampleOffsetInByte;
					const remainingCap = capacity - used;
					const maxNeeded = total === null ? remainingCap : total - produced < BigInt(remainingCap) ? Number(total - produced) : remainingCap;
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
		} catch (error) {
			if (!context.signal?.aborted) this.cachedDevice = null;
			throw error;
		} finally {
			clearInterval(progressTimer);
			context.signal?.removeEventListener("abort", abort);
			reportProgress(true);
			finishTransport();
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
		const api = this.usb();
		this.attach(api);
		const cached = this.cachedDevice;
		if (cached && isSlogic(cached) && cached.vendorId === this.identity.vendorId && cached.productId === this.identity.productId && (!this.identity.serialNumber || normalizeSerial(cached.serialNumber) === this.identity.serialNumber)) return cached;
		const devices = (await api.getDevices()).filter((device) => isSlogic(device) && device.vendorId === this.identity.vendorId && device.productId === this.identity.productId && (!this.identity.serialNumber || normalizeSerial(device.serialNumber) === this.identity.serialNumber));
		if (!devices.length) throw new this.sdk.ComponentError("driver.slogic8u2.error.unavailable");
		if (devices.length > 1) throw new this.sdk.ComponentError("driver.slogic8u2.error.ambiguous");
		this.cachedDevice = devices[0];
		return this.cachedDevice;
	}
};
function createWorker(sdk) {
	return {
		id: descriptor.id,
		createDevice: (initialization) => new SlogicDevice(sdk, initialization)
	};
}
export { component, createWorker, manifest };
