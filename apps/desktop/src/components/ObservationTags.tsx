import { observationTopics, toggleObservationTag } from "@classmemo/shared";
import { useId, type RefObject } from "react";
import { TagInput } from "./controls";
import { Field } from "./ui";

export function ObservationTagPicker({ value = [], onChange, number }: {
  value?: string[];
  onChange: (tags: string[]) => void;
  number: number;
}) {
  return (
    <fieldset className="observation-tag-picker full">
      <legend>观察标签 {number}</legend>
      <div className="observation-tag-options">
        {observationTopics.map(tag => (
          <button type="button" key={tag} aria-pressed={value.includes(tag)}
            onClick={() => onChange(toggleObservationTag(value, tag))}>
            {tag}
          </button>
        ))}
      </div>
      <Field label={`补充标签 ${number}`}>
        <TagInput value={value.filter(tag => !observationTopics.includes(tag))}
          onChange={extra => onChange([...new Set([...value.filter(tag => observationTopics.includes(tag)), ...extra])])}
          placeholder="其他自定义标签，用顿号分隔" />
      </Field>
    </fieldset>
  );
}

export function ObservationTagFilter({ value, onChange, inputRef }: {
  value: string;
  onChange: (tag: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  return (
    <div className="observation-tag-filter">
      <label htmlFor={id}>观察标签</label>
      <input ref={inputRef} id={id} type="search" list={id + "-options"} value={value}
        placeholder="全部标签" onChange={event => onChange(event.target.value)} />
      <datalist id={id + "-options"}>
        {observationTopics.map(tag => <option key={tag} value={tag} />)}
      </datalist>
    </div>
  );
}
