// Type declarations for the programmatic API exported by index.js.
// Hand-written from the JSDoc in lib/.

export type Samples = ArrayLike<number>;
export type Unit = 'g' | 'm/s2' | 'mm/s' | 'in/s' | 'um' | 'mil';
export type WindowName = 'hann' | 'hamming' | 'blackman' | 'rectangular' | string;

export interface Spectrum {
    frequencies: number[];
    amplitudes: number[];
    resolution: number;
    nfft: number;
    window?: string;
}

export interface Peak {
    frequency: number;
    amplitude: number;
}

export namespace stats {
    interface FeaturesOptions {
        /** Subtract the mean before computing AC features. Default true. */
        removeDc?: boolean;
    }
    interface Features {
        count: number;
        mean: number;
        rms: number;
        peak: number;
        peakToPeak: number;
        stdDev: number;
        crestFactor: number | null;
        shapeFactor: number | null;
        impulseFactor: number | null;
        skewness: number | null;
        kurtosis: number | null;
    }
    /** Time-domain features of a vibration waveform. */
    function features(samples: Samples, opts?: FeaturesOptions): Features;
}

export namespace fft {
    /** Standard gravity, m/s^2. */
    const G: number;
    const WINDOWS: Record<string, { fn: (i: number, n: number) => number; coherentGain: number }>;
    const MAX_BANDS: number;
    const VELOCITY_BAND: number[];
    function nextPow2(n: number): number;
    /** In-place iterative radix-2 FFT; `re` and `im` must have a power-of-two length. */
    function fftInPlace(re: Float64Array, im: Float64Array): void;
    function ifftInPlace(re: Float64Array, im: Float64Array): void;
    interface SpectrumOptions {
        window?: WindowName;
        removeDc?: boolean;
    }
    /** Single-sided amplitude spectrum (peak amplitude per bin, in input units). */
    function spectrum(samples: Samples, sampleRate: number, opts?: SpectrumOptions): Spectrum;
    /** RMS average of the spectra of half-overlapping segments (length in samples); one plain spectrum below 1.5 segments. */
    function averagedSpectrum(samples: Samples, sampleRate: number, length: number, opts?: SpectrumOptions): Spectrum;
    function peaks(spec: Spectrum, count?: number, opts?: { minFrequency?: number }): Peak[];
    function interpolatePeak(spec: Spectrum, k: number): Peak;
    interface BandRmsOptions {
        fmin?: number;
        fmax?: number;
        integrate?: boolean;
        differentiate?: boolean;
        /** Default 'rectangular'. */
        window?: WindowName;
    }
    function bandRms(samples: Samples, sampleRate: number, opts?: BandRmsOptions): number;
    interface Band {
        name?: string;
        fromHz?: number;
        toHz?: number;
        fromOrder?: number;
        toOrder?: number;
    }
    interface BandResult {
        name: string;
        fromHz: number;
        toHz: number;
        rms: number;
        fromOrder?: number;
        toOrder?: number;
    }
    /** Returns null when valid, or an error message. */
    function validateBands(bands: unknown): string | null;
    function bandsRms(samples: Samples, sampleRate: number, bands: Band[], opts?: { shaftHz?: number }): BandResult[];
    function resolveVelocityBand(
        fmin: number | null | undefined,
        fmax: number | null | undefined,
        sampleRate: number
    ): { band: [number, number]; warnings: string[] };
    interface AccelerationRmsOptions {
        unit?: 'g' | 'm/s2';
        fmin?: number;
        fmax?: number;
        /** Default 'rectangular'. */
        window?: WindowName;
    }
    function velocityRmsFromAcceleration(samples: Samples, sampleRate: number, opts?: AccelerationRmsOptions): number;
}

export type Zone = 'A' | 'B' | 'C' | 'D';
export type Boundaries = number[] | [number, number, number];

export namespace zones {
    const STATUS_AS_OF: string;
    interface PresetClass {
        id: string;
        label: string;
        boundaries: number[] | null;
    }
    interface Preset {
        id: string;
        label: string;
        status: string;
        note?: string;
        measurement?: string;
        unit: string;
        classes: PresetClass[];
    }
    const PRESETS: Preset[];
    const ZONES: Zone[];
    const DEFAULT_BASELINE_RATIOS: number[];
    function getPreset(id: string): Preset | null;
    function getClass(presetId: string, classId: string): PresetClass | null;
    /** Returns null when valid, or an error message. */
    function validateBoundaries(b: unknown): string | null;
    function classify(value: number, boundaries: Boundaries): Zone;
    function validateHysteresis(margin: unknown): string | null;
    function classifyWithHysteresis(value: number, boundaries: Boundaries, previousZone: Zone | string | null, margin: number): Zone;
    function validateBaseline(baseline: unknown, ratios: unknown): string | null;
    function baselineBoundaries(baseline: number, ratios?: number[]): number[];
}

export namespace envelope {
    const DEFAULT_BAND: number[];
    function resolveBand(band: number[], sampleRate: number): { band: number[]; warnings: string[] };
    interface EnvelopeOptions {
        band?: number[] | 'auto';
        window?: WindowName;
    }
    function envelope(samples: Samples, sampleRate: number, opts?: EnvelopeOptions): { envelope: number[]; band: number[]; warnings: string[] };
    function envelopeSpectrum(samples: Samples, sampleRate: number, opts?: EnvelopeOptions): Spectrum & { band: number[]; warnings: string[] };
}

export type FaultName = 'BPFO' | 'BPFI' | 'BSF' | 'FTF';

export namespace bearing {
    const NAMES: FaultName[];
    interface BearingGeometry {
        balls: number;
        ballDiameter: number;
        pitchDiameter: number;
        /** Degrees, default 0. */
        contactAngle?: number;
    }
    interface BearingOrders {
        bpfo?: number;
        bpfi?: number;
        bsf?: number;
        ftf?: number;
    }
    /** Bearing defect frequencies as multiples of shaft speed (orders). */
    function faultOrders(spec: BearingGeometry | BearingOrders | Record<string, unknown>): Partial<Record<FaultName, number>>;
}

export namespace diagnose {
    const FAULTS: Record<FaultName, string>;
    interface AnalyzeOptions {
        unit?: Unit;
        rpm?: number;
        nominalRpm?: number;
        tolerance?: number;
        bearing?: bearing.BearingGeometry | bearing.BearingOrders;
        band?: number[] | 'auto';
        findings?: boolean;
        threshold?: number;
        shaftMin?: number;
        peaks?: number;
        averageShort?: boolean;
    }
    interface Finding {
        fault: string;
        confidence: 'high' | 'medium' | string;
        evidence: string;
    }
    interface BearingIndicator {
        order: number;
        freq: number;
        amp: number;
        ratio: number;
        harmonics: unknown;
    }
    interface AnalyzeResult {
        speed: { hz: number; rpm: number; source: string };
        shaft: { x1: number; x2: number; x3: number; x2_x1: number };
        envelope: { band: number[]; peaks: Array<{ frequency: number; order: number; amplitude: number }> };
        bearing?: Partial<Record<FaultName, BearingIndicator | null>>;
        findings?: Finding[];
        warnings?: string[];
    }
    type Axis = 'x' | 'y' | 'z';
    interface AxesResult {
        axes: Partial<Record<Axis, AnalyzeResult>>;
        findings?: Array<Finding & { axis: Axis }>;
    }
    function findings(result: AnalyzeResult, envSpec: Spectrum, opts?: Record<string, unknown>): Finding[];
    /** Full diagnosis of a waveform. */
    function analyze(samples: Samples, sampleRate: number, opts?: AnalyzeOptions): AnalyzeResult;
    /** Diagnosis of each axis of a sensor, with the findings of all axes together. */
    function analyzeAxes(samples: Partial<Record<Axis, Samples>>, sampleRate: number, opts?: AnalyzeOptions): AxesResult;
}

export namespace decode {
    type SampleType = 'int8' | 'uint8' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'float32' | 'float64';
    const TYPES: Record<SampleType, { size: number; get: string }>;
    interface DecodeOptions {
        type?: SampleType;
        endian?: 'le' | 'be';
        scale?: number;
        offset?: number;
        maxLength?: number;
    }
    /** Decode a binary waveform into an array of numbers. */
    function decode(data: ArrayBuffer | Uint8Array, opts?: DecodeOptions): number[];
}

export namespace velocity {
    interface VelocityOptions {
        unit?: Unit;
        fmin?: number;
        fmax?: number;
        /** Default 'rectangular'. */
        window?: WindowName;
    }
    /** RMS in mm/s, the band used and any warnings. */
    function velocityRms(samples: Samples, sampleRate: number, opts?: VelocityOptions): { rms: number; band: number[]; warnings: string[] };
}

export namespace trend {
    const HOUR_MS: number;
    const MAX_POINTS: number;
    function toTimeMs(value: unknown): number | null;
    interface TrendOptions {
        maxPoints?: number;
        maxAgeMs?: number;
        alpha?: number;
    }
    interface TrendPoint {
        value: number;
        ewma: number;
        slopePerHour: number | null;
        count: number;
    }
    interface TrendState {
        ewma: number | null;
        times: number[];
        values: number[];
    }
    class Trend {
        constructor(opts?: TrendOptions);
        /** Restore serialized state, or return an empty trend if the state is invalid. */
        static fromJSON(data: unknown, opts?: TrendOptions): Trend;
        maxPoints: number;
        maxAgeMs: number;
        alpha: number;
        times: number[];
        values: number[];
        ewma: number | null;
        reset(): void;
        push(value: number, timeMs: number): TrendPoint;
        slopePerHour(): number | null;
        toJSON(): TrendState;
    }
}
