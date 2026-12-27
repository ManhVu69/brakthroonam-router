import '../styles/day-night-toggle.css';

// Star positions inside the 48×24 track; each twinkles on its own offset.
const STARS = [
  { x: 7, y: 6, size: 1.5 },
  { x: 14, y: 13, size: 1 },
  { x: 20, y: 5, size: 1 },
  { x: 11, y: 18, size: 1 },
  { x: 25, y: 11, size: 1.5 },
];

/**
 * Theme switch drawn as a small sky: the sun slides across and turns into the moon,
 * clouds sink away and stars come out when switching to dark.
 */
export default function DayNightToggle({ isNight, onToggle }) {
  const label = isNight ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isNight}
      aria-label="Giao diện tối"
      title={label}
      className="day-night-toggle"
      data-scene={isNight ? 'night' : 'day'}
      onClick={onToggle}
    >
      <span className="dnt-stars" aria-hidden="true">
        {STARS.map((star, index) => (
          <span
            key={index}
            className="dnt-star"
            style={{ '--x': `${star.x}px`, '--y': `${star.y}px`, '--size': `${star.size}px`, '--i': index }}
          />
        ))}
      </span>
      <span className="dnt-cloud dnt-cloud--back" aria-hidden="true" />
      <span className="dnt-cloud dnt-cloud--front" aria-hidden="true" />
      <span className="dnt-hill" aria-hidden="true" />
      <span className="dnt-orb" aria-hidden="true" />
    </button>
  );
}
