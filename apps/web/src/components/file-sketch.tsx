// The drawings are marginalia. All status, amount and access information
// lives in the answer, including when the page has no room for a sketch.
const sketches: Record<string, string> = {
  compare:
    "M32 63l-8-43 27-6 10 8 7 28M29 27l16-3m-14 10 21-4m-20 11 13-2m-11 9 10-1 M61 25l12-10 26 6-7 45-31-5 M72 15l-1 10-10 1m11 7 17 3m-18 4 14 2m-14 6 8 1 M45 58q3-10 14-7 12 4 6 15-6 10-16 4-6-4-4-12m16 12 12 11 3-3-12-11m-14-7q1-5 6-5",
  current:
    "M39 64l-7-47 8 3 6-5 8 2 6-5 7 3 7-5 6 38M42 27l24-4m-22 11 10-2m8-1 7-1m-24 12 9-2m8 0 9-2M46 51l14-3M45 59l7-1 M68 62c-14-16 11-31 22-18 12 16-8 30-22 18m10-15c-10-1-8 6 0 6 7 0 6 8-2 7m0-16 2 19M60 66q8 6 26 1l-1 6q-18 6-28-1l1-7m34-37 6-6m-2 16 11-3",
  lodging:
    "M35 64l-4-33q0-5 5-6l52-5q7-1 8 6l3 30q1 7-5 8l-55 4q-5 0-5-5M50 23l-1-6q1-7 14-6 10-1 11 5v4m-20 3-1-6 16-1v5M44 26l4 40m3-41 4 40m23-42 4 41m2-41 4 39M33 36q9 1 9-10m46-4q0 8 9 8M35 57q9 0 10 9m45-4q-1-8 8-9M60 43l9-10 8 8-10 10zM39 69l1 5 7-1-1-5m40-4 1 5h6v-6",
  support:
    "M46 64C21 41 55 6 79 25c24 20-6 60-33 39M54 21l-1-6 10-1 1 6m-15-6-1-5 19-1 1 5zM78 23l4-6 6 5-4 5M62 26l1 4m15 12 4-1M67 61l1 4M43 46h5m14-2 13-12M59 44c0-6 9-5 8 0s-7 6-8 0M95 35l12-4m-12 12 9-1m-80-9 10 1m-16 9 12-1m-6 12 10-2",
  release:
    "M12 63c11 10 30 9 34 1 4-9-9-7-7 0 3 11 21 11 31-2M49 32l62-19-24 43-15-12-12 10 2-17zM62 37l40-20-30 27M60 54l7-14 4 4m-4-4 32-21M29 19l11 6m-4-16 9 10m55 32 8 4m-9 2 5 6M74 63l3-4",
  access:
    "M42 35l41-4q4 0 5 5l3 26q0 6-6 6l-37 4q-6 0-6-5l-3-26q0-5 3-6M48 33c-6-30 29-34 31-3M54 34c-6-23 18-25 19-3M61 49c-2-8 11-9 11-1 0 3-2 4-4 5l2 7-7 1 1-8q-3-2-3-4M46 61l5 8m-6-14 9 12m-9-19 6 9M91 22l7-8m-4 15 11-3M23 27l9 5m-2-17 8 9",
  unknown:
    "M25 67l-3-39 17-3 9 6 27-3 1 7M26 66l8-28 33-4m-41 34 43-6 M66 52C55 25 95 17 99 42c4 22-25 29-33 10M94 58l15 12-4 4-15-13M76 40c-1-9 13-9 12-1 0 5-7 4-6 10m0 5h1M49 43l-4 15m-4-14 14 12M72 21l-1-7m9 6 2-12m7 13 5-7",
  filing:
    "M33 27q1-6 5-6l51-4q6-1 6 5l2 40q0 5-6 5l-51 4q-5 0-5-5zM35 37l60-5M47 13l1 12m30-15 2 13M37 48l58-4m-58 15 58-5M50 37l3 32m12-33 3 32m11-34 3 33M56 41l3 3 10-12M82 55q12-8 17 2 5 12-9 13-16 1-8-15M102 39l7-7m-6 13 10-2",
};

export function FileSketch({ file }: { file: string }) {
  const shape = sketches[file];
  if (!shape) return null;
  return (
    <div className="file-sketch" aria-hidden="true">
      <svg
        viewBox="0 0 125 90"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M25 77q26-4 74-4m-54 7q28-3 43-2"
          opacity=".54"
          strokeWidth="1.5"
        />
        <path d={shape} />
      </svg>
    </div>
  );
}
