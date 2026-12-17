import React, { useRef, useState } from 'react';
import type { NoteDrawingPoint, NoteDrawingStroke } from '../../types/studyflow';

export type DrawTool = 'pen' | 'highlighter' | 'eraser' | 'select';

interface NoteDrawingCanvasProps {
  strokes: NoteDrawingStroke[];
  interactive: boolean;
  visible: boolean;
  tool: DrawTool;
  color: string;
  size: number;
  onChangeStrokes: (next: NoteDrawingStroke[]) => void;
}

function pointsToPath(points: NoteDrawingPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.5).toFixed(1)} ${(p.y + 0.5).toFixed(1)}`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(1);
    const midY = ((prev.y + curr.y) / 2).toFixed(1);
    d += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)} ${midX} ${midY}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function strokeBounds(stroke: NoteDrawingStroke) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of stroke.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function hitTestStroke(stroke: NoteDrawingStroke, x: number, y: number, tolerance: number): boolean {
  const pad = Math.max(tolerance, stroke.size * 0.75 + 6);
  const b = strokeBounds(stroke);
  if (x < b.minX - pad || x > b.maxX + pad || y < b.minY - pad || y > b.maxY + pad) {
    return false;
  }
  for (const p of stroke.points) {
    const dx = p.x - x;
    const dy = p.y - y;
    if (dx * dx + dy * dy <= pad * pad) return true;
  }
  return false;
}

export const NoteDrawingCanvas: React.FC<NoteDrawingCanvasProps> = ({
  strokes,
  interactive,
  visible,
  tool,
  color,
  size,
  onChangeStrokes,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draftStroke, setDraftStroke] = useState<NoteDrawingStroke | null>(null);
  const [selectedStrokeId, setSelectedStrokeId] = useState<string | null>(null);
  const dragOriginRef = useRef<{ strokeId: string; lastX: number; lastY: number } | null>(null);
  const erasingRef = useRef(false);

  if (!visible && !interactive) return null;

  const getPoint = (e: React.PointerEvent<SVGSVGElement>): NoteDrawingPoint => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.round((e.clientX - rect.left) * 10) / 10,
      y: Math.round((e.clientY - rect.top) * 10) / 10,
    };
  };

  const eraseAt = (x: number, y: number) => {
    const remaining = strokes.filter((s) => !hitTestStroke(s, x, y, Math.max(10, size * 1.5)));
    if (remaining.length !== strokes.length) {
      onChangeStrokes(remaining);
      if (selectedStrokeId && !remaining.some((s) => s.id === selectedStrokeId)) {
        setSelectedStrokeId(null);
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPoint(e);

    if (tool === 'eraser') {
      erasingRef.current = true;
      eraseAt(pt.x, pt.y);
      return;
    }

    if (tool === 'select') {
      const hit = [...strokes].reverse().find((s) => hitTestStroke(s, pt.x, pt.y, 12));
      if (hit) {
        setSelectedStrokeId(hit.id);
        dragOriginRef.current = { strokeId: hit.id, lastX: pt.x, lastY: pt.y };
      } else {
        setSelectedStrokeId(null);
        dragOriginRef.current = null;
      }
      return;
    }

    setSelectedStrokeId(null);
    const nextStroke: NoteDrawingStroke = {
      id: `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tool: tool === 'highlighter' ? 'highlighter' : 'pen',
      color,
      size: tool === 'highlighter' ? Math.max(10, size * 2.4) : size,
      opacity: tool === 'highlighter' ? 0.34 : 0.96,
      points: [pt],
    };
    setDraftStroke(nextStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const pt = getPoint(e);

    if (tool === 'eraser' && erasingRef.current) {
      eraseAt(pt.x, pt.y);
      return;
    }

    if (tool === 'select' && dragOriginRef.current) {
      const { strokeId, lastX, lastY } = dragOriginRef.current;
      const dx = pt.x - lastX;
      const dy = pt.y - lastY;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      dragOriginRef.current = { strokeId, lastX: pt.x, lastY: pt.y };
      onChangeStrokes(
        strokes.map((s) =>
          s.id === strokeId
            ? { ...s, points: s.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
            : s,
        ),
      );
      return;
    }

    if (draftStroke) {
      const last = draftStroke.points[draftStroke.points.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) return;
      setDraftStroke((prev) => (prev ? { ...prev, points: [...prev.points, pt] } : null));
    }
  };

  const handlePointerUp = () => {
    erasingRef.current = false;
    dragOriginRef.current = null;
    if (draftStroke) {
      onChangeStrokes([...strokes, draftStroke]);
      setDraftStroke(null);
    }
  };

  const allStrokes = draftStroke ? [...strokes, draftStroke] : strokes;
  const selectedStroke = selectedStrokeId ? allStrokes.find((s) => s.id === selectedStrokeId) : null;
  const selectedBox = selectedStroke ? strokeBounds(selectedStroke) : null;

  return (
    <svg
      ref={svgRef}
      aria-label="Note drawing ink layer"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`absolute inset-0 w-full h-full z-20 ${
        interactive ? 'pointer-events-auto touch-none' : 'pointer-events-none'
      } ${
        interactive
          ? tool === 'select'
            ? 'cursor-move'
            : tool === 'eraser'
              ? 'cursor-cell'
              : 'cursor-crosshair'
          : ''
      }`}
    >
      {allStrokes.map((stroke) => (
        <path
          key={stroke.id}
          d={pointsToPath(stroke.points)}
          fill="none"
          stroke={stroke.color}
          strokeWidth={stroke.size}
          strokeOpacity={stroke.opacity}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {interactive && selectedBox && (
        <rect
          x={selectedBox.minX - 6}
          y={selectedBox.minY - 6}
          width={Math.max(12, selectedBox.maxX - selectedBox.minX + 12)}
          height={Math.max(12, selectedBox.maxY - selectedBox.minY + 12)}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={1.5}
          strokeDasharray="4 3"
          rx={4}
        />
      )}
    </svg>
  );
};
