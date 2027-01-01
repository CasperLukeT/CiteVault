import type { ReactNode } from "react";

interface Props {
  content: string;
  className: "key-values" | "passage-values";
  reference?: ReactNode;
}

export function TableRow({ content, className, reference }: Props) {
  const cells = content.split(" | ").map((cell) => {
    const index = cell.indexOf(": ");
    return { cell, index };
  });
  // An unfamiliar row format still needs to show the full original excerpt.
  if (cells.some(({ cell, index }) => index < 1 || index + 2 >= cell.length))
    return <p>{content}</p>;
  return (
    <dl className={className}>
      {cells.map(({ cell, index }, position) => (
        <div key={position}>
          <dt>{cell.slice(0, index)}</dt>
          <dd>
            {cell.slice(index + 2)}
            {position === 0 && reference}
          </dd>
        </div>
      ))}
    </dl>
  );
}
