type Frame = (t: number, env?: { paper?: boolean; color?: Uint8Array }) => string;
export declare const meta: {
    name: string;
    category: "generative";
    note: string;
    cols: number;
    rows: number;
    fps: number;
};
export default function plasma(): Frame;
