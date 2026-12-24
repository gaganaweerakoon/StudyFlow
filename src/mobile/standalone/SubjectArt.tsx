import { useId, useState, type CSSProperties } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { subjectDesigns, type SubjectDesign } from './model';

function automaticDesign(title: string): SubjectDesign {
  if (/chem/i.test(title)) return 'Flasks';
  if (/physics/i.test(title)) return 'Atom';
  if (/math/i.test(title)) return 'Graph';
  return 'Book';
}

// Each cover inherits the subject's accent, including user-created subjects.
export function SubjectArt({ title, illustration }: { title: string; illustration?: SubjectDesign }) {
  const design = illustration ?? automaticDesign(title);
  const id = useId();
  const paint = 'url(#' + id + ')';
  return (
    <svg
      className="sub-art"
      data-design={design}
      viewBox="0 0 150 108"
      fill="none"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2=".8" y2="1">
          <stop stopColor="currentColor" stopOpacity=".52" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      <circle cx="83" cy="60" r="49" fill="currentColor" opacity=".09" />
      <circle cx="83" cy="60" r="59" stroke="currentColor" opacity=".19" />
      <ellipse cx="82" cy="93" rx="49" ry="5" fill="currentColor" opacity=".18" />
      {design === 'Flasks' ? (
        <>
          <g stroke="currentColor" strokeWidth="1.5" opacity=".55">
            <path d="M13 44l13-8 13 7v15l-13 8-13-7zM26 36V23l12-7M39 43l14-7m-27 30v11M119 60l15 9v15" />
            <circle cx="38" cy="16" r="3" />
            <circle cx="26" cy="77" r="3" />
          </g>
          <g transform="rotate(20 107 53)">
            <rect
              x="96"
              y="21"
              width="22"
              height="69"
              rx="11"
              fill="#fff"
              fillOpacity=".86"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path d="M99 44q9-5 16 0v35a8 8 0 0 1-16 0z" fill={paint} />
            <rect
              x="93"
              y="18"
              width="28"
              height="7"
              rx="3"
              fill="white"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path d="M99 33h7m-7 6h4" stroke="currentColor" strokeWidth="2" />
          </g>
          <path
            d="M58 34v17L36 82q-6 11 7 11h51q12 0 6-11L78 51V34"
            fill="#fff"
            fillOpacity=".95"
            stroke="currentColor"
            strokeWidth="2.5"
          />
          <rect
            x="54"
            y="29"
            width="28"
            height="7"
            rx="3"
            fill="white"
            stroke="currentColor"
            strokeWidth="2.5"
          />
          <path d="M54 64q8-5 16 0t13 0l14 20q3 6-4 6H43q-7 0-3-6z" fill={paint} />
          <path d="M62 44h6m-6 6h4m-6 6h8" stroke="currentColor" strokeWidth="2" />
          <g fill="white">
            <circle cx="57" cy="76" r="4" />
            <circle cx="67" cy="82" r="2" />
            <circle cx="77" cy="72" r="3" />
          </g>
          <g fill={paint}>
            <circle cx="69" cy="18" r="5" />
            <circle cx="57" cy="10" r="2.5" />
            <circle cx="82" cy="9" r="3" />
          </g>
        </>
      ) : design === 'Atom' ? (
        <g transform="translate(81 53) rotate(-15)">
          {[0, 60, 120].map((angle, i) => (
            <g key={angle} transform={'rotate(' + angle + ')'}>
              <ellipse rx="54" ry="19" stroke="currentColor" strokeWidth="2.3" />
              <circle
                cx={i === 1 ? -44 : 44}
                cy={i === 2 ? -11 : 11}
                r="5.8"
                fill="currentColor"
                stroke="white"
                strokeWidth="1.8"
              />
            </g>
          ))}
          <circle r="15" fill={paint} stroke="white" strokeWidth="2" />
          <ellipse cx="-4" cy="-5" rx="5" ry="3.5" fill="white" opacity=".68" />
        </g>
      ) : design === 'Graph' ? (
        <>
          <g transform="rotate(-9 80 54)">
            <rect
              x="37"
              y="16"
              width="86"
              height="76"
              rx="8"
              fill="white"
              fillOpacity=".86"
              stroke="currentColor"
              strokeWidth="2"
            />
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <path
                key={i}
                d={'M' + (50 + i * 12) + ' 19v70 M40 ' + (24 + i * 12) + 'h80'}
                stroke="currentColor"
                opacity=".2"
              />
            ))}
            <path
              d="M44 62h71l-4-4m4 4-4 4M74 85V23l-4 4m4-4 4 4"
              stroke="currentColor"
              strokeWidth="1.8"
            />
            <path d="M43 33Q76 124 112 32" stroke="currentColor" strokeWidth="3.8" />
            <circle cx="76" cy="78" r="4" fill="currentColor" />
          </g>
          <path
            d="M93 96h50l-50-50zM103 86h16l-16-16z"
            fill={paint}
            fillRule="evenodd"
            stroke="white"
            strokeWidth="1.5"
          />
          <path d="M99 95v-4m6 4v-3m6 3v-4m6 4v-3m6 3v-4" stroke="white" />
        </>
      ) : design === 'DNA' ? (
        <g transform="rotate(28 80 54)" stroke="currentColor">
          {[13, 20, 28, 40, 48, 56, 64, 74, 82, 90, 97].map(y => {
            const width = 23 * Math.cos((y - 12) * Math.PI / 42);
            return <path key={y} d={`M${80-width} ${y}h${2*width}`} strokeWidth="3" opacity=".6" />;
          })}
          {['M57 10c0 22 46 23 46 44S57 76 57 98','M103 10c0 22-46 23-46 44s46 22 46 44'].map(d => (
            <g key={d}>
              <path d={d} stroke="white" strokeWidth="10" />
              <path d={d} stroke={paint} strokeWidth="7" />
            </g>
          ))}
        </g>
      ) : design === 'Globe' ? (
        <g stroke="currentColor" strokeWidth="2.5">
          <path d="M80 87v9m-19 1h38M54 10a45 45 0 1 0 53 73" strokeWidth="4" />
          <g transform="rotate(-31 80 47)">
            <circle cx="80" cy="47" r="36" fill="white" />
            <ellipse cx="80" cy="47" rx="17" ry="36" />
            <path d="M45 47h70M51 26q29 10 58 0M51 68q29-10 58 0" />
            <circle cx="80" cy="47" r="36" fill={paint} opacity=".4" />
          </g>
        </g>
      ) : design === 'Code' ? (
        <g stroke="currentColor" strokeWidth="2.5">
          <rect x="33" y="19" width="96" height="66" rx="7" fill="white" />
          <rect x="39" y="25" width="84" height="53" rx="3" fill={paint} stroke="none" />
          <path d="m65 41-12 10 12 10m32-20 12 10-12 10m-11-25-10 30" stroke="white" strokeWidth="5" />
          <path d="M23 84h116l-6 7H29Z" fill="white" />
          <path d="M71 86h20" />
        </g>
      ) : design === 'Palette' ? (
        <g stroke="currentColor" strokeWidth="2.5">
          <path d="M77 14c-61 1-64 82-6 81 27 0-5-28 26-28 41 0 16-55-20-53Z" fill="white" />
          <g fill={paint} stroke="none">
            <circle cx="53" cy="39" r="8" /><circle cx="76" cy="29" r="8" />
            <circle cx="98" cy="42" r="8" /><circle cx="45" cy="62" r="8" />
          </g>
          <circle cx="62" cy="78" r="6" fill={paint} />
          <path d="M90 72q39-68 44-59t-35 65Z" fill={paint} />
          <path d="M99 78Q96 98 74 92c13-9 5-18 16-20Z" fill="white" />
        </g>
      ) : design === 'Words' ? (
        <g stroke="currentColor" strokeWidth="2.5">
          <path d="M36 19h57q7 0 7 7v37H57L40 77V63h-4q-7 0-7-7V26q0-7 7-7Z" fill="white" />
          <path d="M47 53l10-24 10 24m-16-8h12" strokeWidth="4" />
          <path d="M81 43h44q7 0 7 7v27q0 7-7 7h-7v12l-15-12H81q-7 0-7-7V50q0-7 7-7Z" fill="currentColor" />
          <path d="M88 57h29m-15-6v6m9 0q-4 13-20 19m4-15q5 10 18 15" stroke="white" strokeWidth="3.5" />
        </g>
      ) : design === 'Chart' ? (
        <g stroke="currentColor" strokeWidth="2.5">
          <rect x="38" y="63" width="19" height="27" rx="3" fill="white" />
          <rect x="70" y="49" width="19" height="41" rx="3" fill={paint} />
          <rect x="102" y="32" width="19" height="58" rx="3" fill={paint} />
          <path d="M30 91h101M33 50l30-23 16 6 32-21m-16 1 16-1-3 14" strokeWidth="4" />
        </g>
      ) : design === 'History' ? (
        <g stroke="currentColor" strokeWidth="2.5" fill="white">
          <path d="m80 12 51 25H29Z" fill={paint} />
          <circle cx="80" cy="27" r="5" stroke="white" />
          {[43,64,85,106].map(x => (
            <g key={x} transform={`translate(${x} 0)`}>
              <path d="M0 42h11v39H0zM-2 46h15M-2 77h15" />
              <path d="M5 52v19" opacity=".6" />
            </g>
          ))}
          <path d="M35 37h90v6H35zm0 45h90v6H35zm-6 6h102v6H29Z" />
        </g>
      ) : design === 'Space' ? (
        <g transform="rotate(-28 80 54)" stroke="currentColor" strokeWidth="2.5">
          <ellipse cx="80" cy="54" rx="61" ry="13" />
          <circle cx="80" cy="54" r="36" fill="white" />
          <path d="M46 44q33-6 67 0M48 69q37 10 64 0M57 28q23-4 46 0" strokeWidth="5" />
          <circle cx="80" cy="54" r="36" fill={paint} opacity=".45" />
          <path d="M19 54a61 13 0 0 0 122 0" stroke="white" strokeWidth="9" />
          <path d="M19 54a61 13 0 0 0 122 0" strokeWidth="5" />
          <circle cx="129" cy="27" r="6" fill={paint} />
        </g>
      ) : (
        <g stroke="currentColor" strokeWidth="2.5" fill="white">
          <path d="M30 32h100v58q-23-3-50 3-30-6-50-3z" fill={paint} />
          <path d="M80 88q-14-10-43-5V23q26-4 43 6 18-10 43-6v60q-26-5-43 5zm0-58v56" />
          <path d="M47 36l22 3m-22 9 22 3m-22 9 18 2m26-23 22-3M91 51l22-3m-22 15 16-2" opacity=".5" />
        </g>
      )}
      <path d="M23 13v10m-5-5h10m106 23v8m-4-4h8M42 86h-8m4-4v8" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function SubjectAppearance({
  title, color, illustration, onColor, onDesign,
}: {
  title: string;
  color: string;
  illustration?: SubjectDesign;
  onColor: (value: string) => void;
  onDesign: (value?: SubjectDesign) => void;
}) {
  const [open, expand] = useState(false);
  const gallery = useId();
  const trigger = useId();
  const auto = automaticDesign(title);
  return (
    <div className="subject-appearance" style={{ '--art-color': color } as CSSProperties}>
      <div className="subject-style-row">
        <label>
          Accent
          <input type="color" value={color} onChange={(e) => onColor(e.target.value)} />
        </label>
        <div>
          <label htmlFor={trigger}>Illustration</label>
          <button
            id={trigger}
            type="button"
            aria-expanded={open}
            aria-controls={gallery}
            className="design-trigger"
            onClick={() => expand(!open)}
          >
            <SubjectArt title={title} illustration={illustration} />
            <span>{illustration || 'Auto · ' + auto}</span>
            <ChevronDown size={16} />
          </button>
        </div>
      </div>
      {open && (
        <div className="design-options" role="group" aria-label="Choose illustration" id={gallery}>
          {[undefined, ...subjectDesigns].map((option) => (
            <button
              key={option || 'auto'}
              type="button"
              aria-pressed={option === illustration}
              onClick={() => {
                onDesign(option);
                expand(false);
                document.getElementById(trigger)?.focus();
              }}
            >
              <SubjectArt title={title} illustration={option} />
              <span>{option || 'Auto · ' + auto}</span>
              {option === illustration && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
