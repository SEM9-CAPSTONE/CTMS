import { useEffect, useRef } from "react";

const width = 300;
const height = 156;

const landscape: ReadonlyArray<readonly [string, string]> = [
	[
		"#dce9dc",
		"M215 25C214 15 223 11 232 15C237-3 260-4 268 15C278 11 288 17 289 26C289 28 287 30 284 30H220C217 30 215 29 215 25Z",
	],
	[
		"#dce9dc",
		"M62 39C62 33 68 30 74 32C77 21 89 21 93 31C100 29 105 33 105 38C105 41 103 42 100 42H67C64 42 62 41 62 39Z",
	],
	["#deebdf", "M2 127L51 84Q61 74 71 84L127 137H7Q-2 135 2 127Z"],
	["#c7ddca", "M33 126L123 30Q134 19 145 30L247 126Z"],
	["#f5faf5", "M102 82L132 46Q135 44 138 49L147 63L135 55L134 74L130 58L119 68Z"],
	["#deebdf", "M168 116L211 71Q224 56 237 72L296 125Q304 134 294 137H162Z"],
	["#b7d2ba", "M2 133C35 116 71 113 103 121C134 130 167 112 190 105C222 98 266 106 298 131V136H4Z"],
	[
		"#eaf2e9",
		"M2 132C32 122 61 125 94 135C113 143 127 145 148 138C180 125 194 120 217 124C240 128 265 126 298 133C300 141 275 142 253 143C213 143 192 151 149 150C109 150 91 143 61 142C40 139 3 145 2 132Z",
	],
	["#d6e7d7", "M100 132L146 94Q156 84 166 95L198 121L181 131L142 143Z"],
];

function paintLandscape(ctx: CanvasRenderingContext2D) {
	for (const [color, outline] of landscape) {
		ctx.fillStyle = color;
		ctx.fill(new Path2D(outline));
	}

	ctx.strokeStyle = "#4b825a";
	ctx.lineWidth = 1.7;
	ctx.lineCap = "round";
	ctx.setLineDash([5, 5]);
	ctx.stroke(new Path2D("M115 121C133 112 146 105 163 104C183 104 185 98 194 88"));
	ctx.setLineDash([]);

	ctx.strokeStyle = "#497e56";
	ctx.lineWidth = 1.5;
	ctx.beginPath();
	ctx.ellipse(194, 88, 8, 3, 0, 0, Math.PI * 2);
	ctx.stroke();
	ctx.fillStyle = "#164d32";
	ctx.fill(new Path2D("M194 86C191 82 181 72 181 63A13 13 0 0 1 207 63C207 71 198 82 194 86Z"));
	ctx.fillStyle = "#eff6ed";
	ctx.beginPath();
	ctx.arc(194, 62, 5.2, 0, Math.PI * 2);
	ctx.fill();

	for (const [x, y, scale] of [
		[48, 125, 1],
		[74, 126, 0.72],
		[251, 137, 0.85],
	]) {
		ctx.save();
		ctx.translate(x, y);
		ctx.scale(scale, scale);
		ctx.fillStyle = x > 200 ? "#4f865d" : "#77a181";
		const tree =
			x > 200
				? "M-16-8L-8-21H-12L-5-32H-8L0-46L8-32H5L12-21H8L16-8Z"
				: "M0-44C5-44 6-34 10-28C19-14 15-8 0-8C-15-8-19-14-10-28C-6-34-5-44 0-44Z";
		ctx.fill(new Path2D(tree));
		ctx.fillStyle = "#2a6240";
		ctx.fillRect(-1.6, x > 200 ? -9 : -22, 3.2, x > 200 ? 13 : 24);
		ctx.restore();
	}
}

export function HostOperationalLandscape() {
	const canvas = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const element = canvas.current;
		const context = element?.getContext("2d");
		if (!element || !context) return;
		const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
		element.width = width * pixelRatio;
		element.height = height * pixelRatio;
		context.scale(pixelRatio, pixelRatio);
		paintLandscape(context);
	}, []);
	return (
		<canvas
			ref={canvas}
			width={width}
			height={height}
			className="block aspect-[300/156] w-[min(52%,250px)]"
		/>
	);
}
