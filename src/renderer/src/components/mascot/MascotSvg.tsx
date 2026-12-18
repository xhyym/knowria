import type { MascotMood, MascotVariant, ThemePackId } from '../../themes/types';

interface MascotSvgProps {
  packId: ThemePackId;
  variant?: MascotVariant;
  mood?: MascotMood;
  className?: string;
}

function FaceExpression({
  mood,
  cx = 60,
  cy = 44,
  eyeSpan = 13,
  blushColor = '#F9A8B8',
  noseType = 'cat',
}: {
  mood: MascotMood;
  cx?: number;
  cy?: number;
  eyeSpan?: number;
  blushColor?: string;
  noseType?: 'cat' | 'dog' | 'bunny' | 'fox';
}) {
  const leftEyeX = cx - eyeSpan;
  const rightEyeX = cx + eyeSpan;
  const eyeY = cy - 2;
  const pupilOffsetY = mood === 'typing' ? 1.5 : mood === 'thinking' ? -1.2 : 0;

  return (
    <g>
      {/* 腮红 */}
      <ellipse
        cx={leftEyeX - 6}
        cy={eyeY + 7}
        rx={5.5}
        ry={3}
        fill={blushColor}
        opacity={mood === 'happy' ? 0.65 : 0.42}
      />
      <ellipse
        cx={rightEyeX + 6}
        cy={eyeY + 7}
        rx={5.5}
        ry={3}
        fill={blushColor}
        opacity={mood === 'happy' ? 0.65 : 0.42}
      />

      {/* 眼睛 */}
      {mood === 'happy' ? (
        <g stroke="#2C2420" strokeWidth="2.4" strokeLinecap="round" fill="none">
          <path d={`M ${leftEyeX - 4} ${eyeY + 1} Q ${leftEyeX} ${eyeY - 4} ${leftEyeX + 4} ${eyeY + 1}`} />
          <path d={`M ${rightEyeX - 4} ${eyeY + 1} Q ${rightEyeX} ${eyeY - 4} ${rightEyeX + 4} ${eyeY + 1}`} />
        </g>
      ) : (
        <g className={mood === 'idle' ? 'mascot-eyes-blink' : undefined}>
          <circle cx={leftEyeX} cy={eyeY + pupilOffsetY} r={3.6} fill="#2A2321" />
          <circle cx={leftEyeX - 1.2} cy={eyeY - 1.2 + pupilOffsetY} r={1.25} fill="#FFFFFF" />
          <circle cx={leftEyeX + 1.1} cy={eyeY + 1.1 + pupilOffsetY} r={0.55} fill="#FFFFFF" opacity="0.8" />

          <circle cx={rightEyeX} cy={eyeY + pupilOffsetY} r={3.6} fill="#2A2321" />
          <circle cx={rightEyeX - 1.2} cy={eyeY - 1.2 + pupilOffsetY} r={1.25} fill="#FFFFFF" />
          <circle cx={rightEyeX + 1.1} cy={eyeY + 1.1 + pupilOffsetY} r={0.55} fill="#FFFFFF" opacity="0.8" />
        </g>
      )}

      {/* 鼻子与嘴巴 */}
      {noseType === 'dog' || noseType === 'fox' ? (
        <g>
          <ellipse cx={cx} cy={cy + 3} rx={3} ry={2.1} fill="#2F2420" />
          {mood === 'typing' ? (
            <circle cx={cx} cy={cy + 7.5} r={2} fill="#D97A7A" />
          ) : (
            <path
              d={`M ${cx - 5} ${cy + 6.5} Q ${cx - 2.2} ${cy + 9.5} ${cx} ${cy + 6.2} Q ${cx + 2.2} ${cy + 9.5} ${cx + 5} ${cy + 6.5}`}
              stroke="#3B2D28"
              strokeWidth="1.7"
              strokeLinecap="round"
              fill="none"
            />
          )}
        </g>
      ) : noseType === 'bunny' ? (
        <g>
          <path
            d={`M ${cx - 2.2} ${cy + 2.5} L ${cx + 2.2} ${cy + 2.5} L ${cx} ${cy + 4.8} Z`}
            fill="#F48CA2"
          />
          <path
            d={`M ${cx - 4.2} ${cy + 6.5} Q ${cx - 1.8} ${cy + 8.8} ${cx} ${cy + 6} Q ${cx + 1.8} ${cy + 8.8} ${cx + 4.2} ${cy + 6.5}`}
            stroke="#4B3E3E"
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
          />
        </g>
      ) : (
        <g>
          <path
            d={`M ${cx - 2} ${cy + 2.5} Q ${cx} ${cy + 4.5} ${cx + 2} ${cy + 2.5}`}
            fill="#F08B9A"
          />
          {mood === 'typing' ? (
            <ellipse cx={cx} cy={cy + 7} rx={2.2} ry={1.8} fill="#EC8B9A" />
          ) : (
            <path
              d={`M ${cx - 4.8} ${cy + 6.3} Q ${cx - 2} ${cy + 9} ${cx} ${cy + 5.8} Q ${cx + 2} ${cy + 9} ${cx + 4.8} ${cy + 6.3}`}
              stroke="#3A3432"
              strokeWidth="1.65"
              strokeLinecap="round"
              fill="none"
            />
          )}
        </g>
      )}
    </g>
  );
}

function MoodDecor({ mood, x = 94, y = 16 }: { mood: MascotMood; x?: number; y?: number }) {
  if (mood === 'thinking') {
    return (
      <g className="mascot-sparkle">
        <circle cx={x - 6} cy={y + 8} r={2.2} fill="var(--brand-primary)" opacity="0.65" />
        <circle cx={x} cy={y + 2} r={3.2} fill="var(--brand-primary)" opacity="0.8" />
        <path
          d={`M ${x + 8} ${y - 6} L ${x + 9.5} ${y - 2} L ${x + 13.5} ${y - 0.5} L ${x + 9.5} ${y + 1} L ${x + 8} ${y + 5} L ${x + 6.5} ${y + 1} L ${x + 2.5} ${y - 0.5} L ${x + 6.5} ${y - 2} Z`}
          fill="var(--brand-primary)"
        />
      </g>
    );
  }
  if (mood === 'happy') {
    return (
      <g className="mascot-sparkle">
        <path
          d={`M ${x} ${y + 3} C ${x - 5} ${y - 2} ${x - 7} ${y - 6} ${x - 3.5} ${y - 8} C ${x - 1.5} ${y - 9} ${x} ${y - 6.8} ${x} ${y - 6.8} C ${x} ${y - 6.8} ${x + 1.5} ${y - 9} ${x + 3.5} ${y - 8} C ${x + 7} ${y - 6} ${x + 5} ${y - 2} ${x} ${y + 3} Z`}
          fill="#F472B6"
        />
      </g>
    );
  }
  return null;
}

function CeladonCatHead({ mood }: { mood: MascotMood }) {
  return (
    <g>
      {/* 猫耳 */}
      <path
        d="M 30 34 L 25 12 Q 24.5 9 27.5 10.5 L 46 21 Z"
        fill="#FCFDFC"
        stroke="#C4DDD8"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M 32 30 L 29 16 L 41 23 Z" fill="#99E6D8" />

      <path
        d="M 90 34 L 95 12 Q 95.5 9 92.5 10.5 L 74 21 Z"
        fill="#FCFDFC"
        stroke="#C4DDD8"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M 88 30 L 91 16 L 79 23 Z" fill="#99E6D8" />

      {/* 圆滚滚青瓷团子脸 */}
      <ellipse
        cx="60"
        cy="44"
        rx="34"
        ry="26"
        fill="#FCFDFC"
        stroke="#C4DDD8"
        strokeWidth="1.8"
      />
      {/* 头顶小青瓷芽纹 */}
      <path
        d="M 60 22 Q 55 18 53 23 Q 56.5 25 60 23.5 Q 63.5 25 67 23 Q 65 18 60 22 Z"
        fill="#14B8A6"
        opacity="0.88"
      />
      {/* 两侧小胡须 */}
      <g stroke="#9BB7B2" strokeWidth="1.3" strokeLinecap="round">
        <line x1="22" y1="43" x2="31" y2="44.5" />
        <line x1="23" y1="49" x2="31" y2="48.5" />
        <line x1="98" y1="43" x2="89" y2="44.5" />
        <line x1="97" y1="49" x2="89" y2="48.5" />
      </g>

      <FaceExpression mood={mood} cx={60} cy={45} eyeSpan={12.5} noseType="cat" />

      {/* 青瓷项圈与金铃铛 */}
      <path
        d="M 41 64 Q 60 70 79 64"
        stroke="#0D9488"
        strokeWidth="4.2"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="60" cy="68.5" r="4.2" fill="#FBBF24" stroke="#D97706" strokeWidth="1.2" />
      <circle cx="58.8" cy="67.3" r="1" fill="#FEF3C7" />
    </g>
  );
}

function MatchaShibaHead({ mood }: { mood: MascotMood }) {
  return (
    <g>
      {/* 柴犬三角立耳 */}
      <path
        d="M 29 33 L 24 11 Q 24 8 27 10 L 45 20 Z"
        fill="#EBA857"
        stroke="#C68436"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M 31 29 L 28.5 15.5 L 40 22 Z" fill="#FDE4C8" />

      <path
        d="M 91 33 L 96 11 Q 96 8 93 10 L 75 20 Z"
        fill="#EBA857"
        stroke="#C68436"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M 89 29 L 91.5 15.5 L 80 22 Z" fill="#FDE4C8" />

      {/* 柴犬圆胖头 */}
      <ellipse
        cx="60"
        cy="44"
        rx="34"
        ry="26.5"
        fill="#F0B162"
        stroke="#C68436"
        strokeWidth="1.7"
      />
      {/* 奶油下颊面罩 */}
      <path
        d="M 28 47 Q 36 37 49 41 Q 60 35 71 41 Q 84 37 92 47 Q 89 67 60 69 Q 31 67 28 47 Z"
        fill="#FFF7EB"
      />
      {/* 标志性豆豆眉 */}
      <ellipse cx="48" cy="33.5" rx="3.4" ry="2.2" fill="#FFF7EB" />
      <ellipse cx="72" cy="33.5" rx="3.4" ry="2.2" fill="#FFF7EB" />

      <FaceExpression
        mood={mood}
        cx={60}
        cy={45}
        eyeSpan={13}
        blushColor="#F59E9E"
        noseType="dog"
      />

      {/* 竹林绿三角巾 */}
      <path
        d="M 40 64 Q 60 71 80 64 L 60 75 Z"
        fill="#10B981"
        stroke="#047857"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </g>
  );
}

function CloudBunnyHead({ mood }: { mood: MascotMood }) {
  return (
    <g>
      {/* 长兔耳（左耳微俏皮歪斜） */}
      <path
        d="M 43 26 C 35 12 31 4 38 3 C 45 2 49 12 51 24 Z"
        fill="#FFFFFF"
        stroke="#C7DDF0"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M 43 23 C 38 13 36 7.5 39.5 7 C 43 6.5 46 13 47.5 22 Z"
        fill="#BAE6FD"
      />
      {/* 右耳 */}
      <path
        d="M 77 26 C 85 12 89 4 82 3 C 75 2 71 12 69 24 Z"
        fill="#FFFFFF"
        stroke="#C7DDF0"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M 77 23 C 82 13 84 7.5 80.5 7 C 77 6.5 74 13 72.5 22 Z"
        fill="#BAE6FD"
      />

      {/* 云朵白兔脸 */}
      <ellipse
        cx="60"
        cy="45"
        rx="32.5"
        ry="25"
        fill="#FFFFFF"
        stroke="#C7DDF0"
        strokeWidth="1.8"
      />
      {/* 小云朵发卡 */}
      <g transform="translate(33, 25) rotate(-14)">
        <circle cx="0" cy="2" r="3.5" fill="#38BDF8" />
        <circle cx="4.5" cy="0.5" r="4.2" fill="#38BDF8" />
        <circle cx="9" cy="2" r="3.2" fill="#38BDF8" />
      </g>

      <FaceExpression
        mood={mood}
        cx={60}
        cy={46}
        eyeSpan={12}
        blushColor="#F9B4C4"
        noseType="bunny"
      />

      {/* 晴空小蝴蝶结 */}
      <path d="M 60 68 L 51 64 L 51 72 Z" fill="#38BDF8" />
      <path d="M 60 68 L 69 64 L 69 72 Z" fill="#38BDF8" />
      <circle cx="60" cy="68" r="2.6" fill="#0284C7" />
    </g>
  );
}

function AmberFoxHead({ mood }: { mood: MascotMood }) {
  return (
    <g>
      {/* 狐狸大耳 + 深色耳尖 */}
      <path
        d="M 28 34 L 22 9 Q 22 6 25.5 8 L 46 21 Z"
        fill="#E87E57"
        stroke="#C05934"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M 24.5 19 L 22 9 Q 22 6 25.5 8 L 32 13 Z" fill="#4E3026" />
      <path d="M 31 30 L 28 17 L 41 23 Z" fill="#FDE4D4" />

      <path
        d="M 92 34 L 98 9 Q 98 6 94.5 8 L 74 21 Z"
        fill="#E87E57"
        stroke="#C05934"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M 95.5 19 L 98 9 Q 98 6 94.5 8 L 88 13 Z" fill="#4E3026" />
      <path d="M 89 30 L 92 17 L 79 23 Z" fill="#FDE4D4" />

      {/* 暖陶狐狸脸 */}
      <path
        d="M 25 46 C 25 28 41 19 60 19 C 79 19 95 28 95 46 C 95 61 79 70 60 70 C 41 70 25 61 25 46 Z"
        fill="#E87E57"
        stroke="#C05934"
        strokeWidth="1.7"
      />
      {/* 蓬松奶油颊毛 */}
      <path
        d="M 26 48 Q 38 40 50 47 Q 60 40 70 47 Q 82 40 94 48 C 91 63 77 70 60 70 C 43 70 29 63 26 48 Z"
        fill="#FFF6EE"
      />

      <FaceExpression
        mood={mood}
        cx={60}
        cy={46}
        eyeSpan={13}
        blushColor="#F5A693"
        noseType="fox"
      />

      {/* 书签暖色小领结 */}
      <path
        d="M 43 65 Q 60 71 77 65"
        stroke="#B84B27"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M 62 67 L 68 75 L 63 74 L 60 76 L 58 68 Z" fill="#F59E0B" />
    </g>
  );
}

function MascotHead({ packId, mood }: { packId: ThemePackId; mood: MascotMood }) {
  if (packId === 'matcha-shiba') return <MatchaShibaHead mood={mood} />;
  if (packId === 'cloud-bunny') return <CloudBunnyHead mood={mood} />;
  if (packId === 'amber-fox') return <AmberFoxHead mood={mood} />;
  return <CeladonCatHead mood={mood} />;
}

function pawColors(packId: ThemePackId): { fill: string; stroke: string; pad: string } {
  if (packId === 'matcha-shiba') return { fill: '#FFF7EB', stroke: '#C68436', pad: '#F0B162' };
  if (packId === 'cloud-bunny') return { fill: '#FFFFFF', stroke: '#C7DDF0', pad: '#BAE6FD' };
  if (packId === 'amber-fox') return { fill: '#FFF6EE', stroke: '#C05934', pad: '#E87E57' };
  return { fill: '#FCFDFC', stroke: '#C4DDD8', pad: '#99E6D8' };
}

function bodyColors(packId: ThemePackId): { fill: string; stroke: string; belly: string } {
  if (packId === 'matcha-shiba') return { fill: '#F0B162', stroke: '#C68436', belly: '#FFF7EB' };
  if (packId === 'cloud-bunny') return { fill: '#FFFFFF', stroke: '#C7DDF0', belly: '#EFF8FF' };
  if (packId === 'amber-fox') return { fill: '#E87E57', stroke: '#C05934', belly: '#FFF6EE' };
  return { fill: '#FCFDFC', stroke: '#C4DDD8', belly: '#EAF8F5' };
}

export function MascotSvg({
  packId,
  variant = 'perch',
  mood = 'idle',
  className,
}: MascotSvgProps) {
  if (packId === 'pure-minimal') {
    return null;
  }

  const paw = pawColors(packId);
  const body = bodyColors(packId);

  // 形态 1：趴在输入框上沿（两只圆爪搭在边框上）
  if (variant === 'perch') {
    return (
      <svg
        viewBox="0 0 120 78"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <g className={mood === 'thinking' ? 'mascot-think' : 'mascot-breathe'}>
          <MascotHead packId={packId} mood={mood} />
          <MoodDecor mood={mood} x={97} y={16} />
        </g>
        {/* 搭在边框上的两只肉肉小爪 */}
        <g>
          <ellipse
            cx="37"
            cy="68.5"
            rx="10.5"
            ry="7"
            fill={paw.fill}
            stroke={paw.stroke}
            strokeWidth="1.7"
          />
          <circle cx="34" cy="69" r="1.6" fill={paw.pad} />
          <circle cx="37" cy="67.5" r="1.7" fill={paw.pad} />
          <circle cx="40" cy="69" r="1.6" fill={paw.pad} />

          <ellipse
            cx="83"
            cy="68.5"
            rx="10.5"
            ry="7"
            fill={paw.fill}
            stroke={paw.stroke}
            strokeWidth="1.7"
          />
          <circle cx="80" cy="69" r="1.6" fill={paw.pad} />
          <circle cx="83" cy="67.5" r="1.7" fill={paw.pad} />
          <circle cx="86" cy="69" r="1.6" fill={paw.pad} />
        </g>
      </svg>
    );
  }

  // 形态 2：侧边栏摇晃小吊坠
  if (variant === 'charm') {
    return (
      <svg
        viewBox="0 0 120 112"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        {/* 挂绳与金属扣环 */}
        <line
          x1="60"
          y1="0"
          x2="60"
          y2="16"
          stroke="var(--border-line-strong)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle
          cx="60"
          cy="19"
          r="5"
          stroke="var(--brand-primary)"
          strokeWidth="2.2"
          fill="var(--bg-surface)"
        />
        <g transform="translate(0, 20)">
          <MascotHead packId={packId} mood={mood} />
          {/* 底部迷你流苏小坠 */}
          <line
            x1="60"
            y1="72"
            x2="60"
            y2="82"
            stroke="var(--brand-primary)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="60" cy="85" r="3.8" fill="var(--brand-primary)" opacity="0.85" />
        </g>
      </svg>
    );
  }

  // 形态 3：右下角完整坐姿陪伴桌宠
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 地面柔影 */}
      <ellipse cx="60" cy="111" rx="30" ry="5.5" fill="rgba(15, 23, 42, 0.1)" />

      <g className={mood === 'thinking' ? 'mascot-think' : 'mascot-breathe'}>
        {/* 蓬松尾巴 */}
        <path
          d="M 85 95 C 106 94 111 76 100 71 C 92 68 85 80 82 88 Z"
          fill={body.fill}
          stroke={body.stroke}
          strokeWidth="1.8"
        />
        {packId === 'amber-fox' && (
          <path d="M 97 72 C 106 72 108 79 101 83 C 96 81 95 76 97 72 Z" fill="#FFF6EE" />
        )}

        {/* 圆滚滚坐姿小身体 */}
        <path
          d="M 34 78 C 34 62 45 58 60 58 C 75 58 86 62 86 78 C 86 98 78 108 60 108 C 42 108 34 98 34 78 Z"
          fill={body.fill}
          stroke={body.stroke}
          strokeWidth="1.8"
        />
        <ellipse cx="60" cy="88" rx="16" ry="14" fill={body.belly} />

        {/* 小脚掌 */}
        <ellipse cx="45" cy="105" rx="9" ry="5.5" fill={paw.fill} stroke={paw.stroke} strokeWidth="1.6" />
        <ellipse cx="75" cy="105" rx="9" ry="5.5" fill={paw.fill} stroke={paw.stroke} strokeWidth="1.6" />

        {/* 头部 */}
        <MascotHead packId={packId} mood={mood} />
        <MoodDecor mood={mood} x={98} y={18} />
      </g>
    </svg>
  );
}
