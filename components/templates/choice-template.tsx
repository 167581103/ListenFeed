"use client";

import { useState } from "react";
import { boundValue, type CardTemplate } from "@/lib/card-template";

type Option = { id: string; label: string };

export function ChoiceTemplate({
  template,
  data,
  progress,
}: {
  template: CardTemplate;
  data: Record<string, unknown>;
  progress: number;
}) {
  const title = String(boundValue(data, template.binds, "title") ?? "");
  const options = (boundValue(data, template.binds, "options") as Option[] | undefined) ?? [];
  const answerId = String(boundValue(data, template.binds, "answerId") ?? "");
  const revealRatio = Number(boundValue(data, template.binds, "revealRatio") ?? 0.68);
  const revealed = progress >= revealRatio;
  const [choice, setChoice] = useState<string | null>(null);

  return (
    <div className="template-choice">
      <h2 className="question">{title}</h2>
      <ul className={`options${revealed ? " revealed" : ""}`}>
        {options.map((option, index) => {
          const answered = choice !== null;
          const isAnswer = option.id === answerId;
          const state = !answered ? "" : isAnswer ? " right" : option.id === choice ? " missed" : " dim";
          return (
            <li key={option.id} style={{ transitionDelay: `${index * 70}ms` }}>
              <button
                type="button"
                className={`option${state}`}
                disabled={!revealed || answered}
                onClick={() => setChoice(option.id)}
              >
                {option.label}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
