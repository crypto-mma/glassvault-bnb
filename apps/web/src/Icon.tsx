const paths = {
  check: 'm4 12.5 5.5 5.5L20 6.5',
  cross: 'M5 5l14 14M19 5 5 19',
  lock: 'M8 11V8a4 4 0 0 1 8 0v3M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z',
  drag: 'm8 7-5 5 5 5M16 7l5 5-5 5',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
