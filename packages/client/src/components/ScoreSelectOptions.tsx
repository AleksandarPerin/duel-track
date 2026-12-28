import type { ScoreOption } from './scoreOptions';

// The choices of a score list: the usual ones first, the rest under their own heading.
export function ScoreSelectOptions({ options }: { options: ScoreOption[] }) {
  const list = (lessCommon: boolean) =>
    options
      .filter((o) => !!o.lessCommon === lessCommon)
      .map((o) => (
        <option key={o.key} value={o.key}>
          {o.label}
        </option>
      ));
  return (
    <>
      {list(false)}
      <optgroup label="Drawn game or time ran out">{list(true)}</optgroup>
    </>
  );
}
