import { ebcdic037 } from "./codePages";

/** Reads a GUID/UUID at offset 0 from the buffer. (RFC 4122) */
const getGUID = (arrayBuffer: ArrayBufferLike, le: boolean) => {
	const buf = new Uint8Array(arrayBuffer);

	const indices = le
		? [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15]
		: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
	const parts = indices.map(index => buf[index].toString(16).padStart(2, "0").toUpperCase());
	const guid = `{${parts[0]}${parts[1]}${parts[2]}${parts[3]}-${parts[4]}${parts[5]}-${parts[6]}${parts[7]}-${parts[8]}${parts[9]}-${parts[10]}${parts[11]}${parts[12]}${parts[13]}${parts[14]}${parts[15]}}`;

	return guid;
};

/** Reads a ULEB128 at offset 0 from the buffer. */
const getULEB128 = (arrayBuffer: ArrayBufferLike) => {
	const buf = new Uint8Array(arrayBuffer);

	let result = 0n;
	let shift = 0n;
	let index = 0;
	while (true) {
		if (shift > 128n || index >= buf.length) {
			return "";
		}
		const byte: bigint = BigInt(buf[index++]);
		result |= (byte & 0x7fn) << shift;
		if ((0x80n & byte) === 0n) {
			return result;
		}
		shift += 7n;
	}
};

/** Reads a SLEB128 at offset 0 from the buffer. */
const getSLEB128 = (arrayBuffer: ArrayBufferLike) => {
	const buf = new Uint8Array(arrayBuffer);

	let result = 0n;
	let shift = 0n;
	let index = 0;
	while (true) {
		if (shift > 128n || index >= buf.length) {
			return "";
		}
		const byte: bigint = BigInt(buf[index++]);
		result |= (byte & 0x7fn) << shift;
		shift += 7n;
		if ((0x80n & byte) === 0n) {
			if (shift < 128n && (byte & 0x40n) !== 0n) {
				result |= ~0n << shift;
				return result;
			}
			return result;
		}
	}
};

/** Reads a uint24 at offset 0 from the buffer. */
const getUint24 = (arrayBuffer: ArrayBufferLike, le: boolean) => {
	const buf = new Uint8Array(arrayBuffer);
	return le ? buf[0] | (buf[1] << 8) | (buf[2] << 16) : (buf[0] << 16) | (buf[1] << 8) | buf[2];
};

const getFloat16 = (exponentWidth: number, significandPrecision: number) => {
	const exponentMask = (2 ** exponentWidth - 1) << significandPrecision;
	const fractionMask = 2 ** significandPrecision - 1;

	const exponentBias = 2 ** (exponentWidth - 1) - 1;
	const exponentMin = 1 - exponentBias;

	return (arrayBuffer: ArrayBufferLike, le: boolean) => {
		const buf = new Uint8Array(arrayBuffer);
		const uint16 = le ? buf[0] | (buf[1] << 8) : (buf[0] << 8) | buf[1];

		const e = (uint16 & exponentMask) >> significandPrecision;
		const f = uint16 & fractionMask;
		const sign = uint16 >> 15 ? -1 : 1;

		if (e === 0) {
			return sign * 2 ** exponentMin * (f / 2 ** significandPrecision);
		} else if (e === 2 ** exponentWidth - 1) {
			return f ? NaN : sign * Infinity;
		}

		return sign * 2 ** (e - exponentBias) * (1 + f / 2 ** significandPrecision);
	};
};

export interface IInspectableType {
	/** Readable label for the type */
	label: string;
	/** Minimum number of bytes needed to accurate disable this type */
	minBytes: number;
	/** Shows the representation of the type from the data view */
	convert(dv: DataView, littleEndian: boolean): string;
}

const inspectTypesBuilder: IInspectableType[] = [
	{ label: "binary", minBytes: 1, convert: dv => dv.getUint8(0).toString(2).padStart(8, "0") },

	{ label: "octal", minBytes: 1, convert: dv => dv.getUint8(0).toString(8).padStart(3, "0") },

	{ label: "uint8", minBytes: 1, convert: dv => dv.getUint8(0).toString() },
	{ label: "int8", minBytes: 1, convert: dv => dv.getInt8(0).toString() },

	{ label: "uint16", minBytes: 2, convert: (dv, le) => dv.getUint16(0, le).toString() },
	{ label: "int16", minBytes: 2, convert: (dv, le) => dv.getInt16(0, le).toString() },

	{ label: "uint24", minBytes: 3, convert: (dv, le) => getUint24(dv.buffer, le).toString() },
	{
		label: "int24",
		minBytes: 3,
		convert: (dv, le) => {
			const uint = getUint24(dv.buffer, le);
			const isNegative = !!(uint & 0x800000);
			return String(isNegative ? -(0xffffff - uint + 1) : uint);
		},
	},

	{ label: "uint32", minBytes: 4, convert: (dv, le) => dv.getUint32(0, le).toString() },
	{ label: "int32", minBytes: 4, convert: (dv, le) => dv.getInt32(0, le).toString() },

	{ label: "uint64", minBytes: 8, convert: (dv, le) => dv.getBigUint64(0, le).toString() },
	{ label: "int64", minBytes: 8, convert: (dv, le) => dv.getBigInt64(0, le).toString() },

	{ label: "ULEB128", minBytes: 1, convert: dv => getULEB128(dv.buffer).toString() },
	{ label: "SLEB128", minBytes: 1, convert: dv => getSLEB128(dv.buffer).toString() },

	{
		label: "float16",
		minBytes: 2,
		convert: (dv, le) => getFloat16(5, 10)(dv.buffer, le).toString(),
	},
	{
		label: "bfloat16",
		minBytes: 2,
		convert: (dv, le) => getFloat16(8, 7)(dv.buffer, le).toString(),
	},

	{ label: "float32", minBytes: 4, convert: (dv, le) => dv.getFloat32(0, le).toString() },
	{ label: "float64", minBytes: 8, convert: (dv, le) => dv.getFloat64(0, le).toString() },

	{ label: "GUID", minBytes: 16, convert: (dv, le) => getGUID(dv.buffer, le) },
];

const addTextDecoder = (encoding: string, minBytes: number, bigEndianAlt?: string) => {
	try {
		new TextDecoder(encoding); // throws if encoding is now supported
	} catch {
		return;
	}

	if (bigEndianAlt) {
		try {
			new TextDecoder(bigEndianAlt); // throws if encoding is now supported
		} catch {
			bigEndianAlt = undefined;
		}
	}

	inspectTypesBuilder.push({
		label: encoding.toUpperCase(),
		minBytes,
		convert: (dv, le) => {
			const utf8 = new TextDecoder(!le && bigEndianAlt ? bigEndianAlt : encoding).decode(dv.buffer);
			for (const char of utf8) return char;
			return utf8;
		},
	});
};

addTextDecoder("ascii", 1);
addTextDecoder("utf-8", 1);
addTextDecoder("utf-16", 2, "utf-16be");
addTextDecoder("gb18030", 2);
addTextDecoder("big5", 2);
addTextDecoder("iso-2022-kr", 2);
addTextDecoder("shift-jis", 2);

inspectTypesBuilder.push({
	label: "EBCDIC",
	minBytes: 1,
	convert: dv => ebcdic037[dv.getUint8(0)],
});

export const inspectableTypes: readonly IInspectableType[] = inspectTypesBuilder;

/**
 * Gets the types the data inspector shows. A selection is decoded from its
 * bytes only, so the types wider than it are left out.
 * @param selected Number of selected bytes that are inspected, or undefined
 * when inspecting the bytes from the focused byte.
 */
export const getInspectableTypes = (selected?: number): readonly IInspectableType[] =>
	selected === undefined ? inspectableTypes : inspectableTypes.filter(t => t.minBytes <= selected);
