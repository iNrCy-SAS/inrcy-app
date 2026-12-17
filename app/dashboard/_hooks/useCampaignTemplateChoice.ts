"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { TemplateDef } from "@/lib/messageTemplates";

const FREE_SUBJECT = "free_subject";

export function useCampaignTemplateChoice(templates: TemplateDef[], restoreKey: string, subject: string, bodyHtml: string) {
  const t = useTranslations("growth");
  const [key, setSelectedKey] = useState("");
  // Switching drafts of the same campaign can keep this editor mounted.
  // The prompt belongs only to the current draft and is never persisted.
  const [brief, setBrief] = useState({ restoreKey, value: "" });
  const instruction = brief.restoreKey === restoreKey ? brief.value : "";
  const setInstruction = (value: string) => setBrief({ restoreKey, value });
  const free = key === FREE_SUBJECT;
  const label = t("campaign_free_subject");
  const selected = free
    ? { key: FREE_SUBJECT, title: label, category: FREE_SUBJECT, subject: "", body: "" }
    : templates.find(template => template.key === key) ?? templates[0];
  const selectedKey = selected?.key ?? "";
  const options = useMemo(() => {
    const categories = new Map<string, TemplateDef>();
    for (const template of templates) {
      if (!categories.has(template.category)) categories.set(template.category, template);
    }
    return [
      { value: FREE_SUBJECT, label },
      ...Array.from(categories.values(), (template, index) => ({
        value: template.key,
        label: `${index + 1}. ${template.title}`,
      })),
    ];
  }, [templates, label]);

  // A generation may finish after a template switch, draft restore or manual edit.
  const revision = useRef(0);
  useEffect(() => {
    revision.current += 1;
  }, [selectedKey, instruction, subject, bodyHtml, restoreKey]);
  const captureRevision = () => {
    const current = revision.current;
    return () => current === revision.current;
  };

  return {
    selected, selectedKey, setSelectedKey, options, captureRevision,
    canGenerate: Boolean(selected && (!free || instruction.trim())),
    instructionField: free ? { value: instruction, onChange: setInstruction } : undefined,
  };
}
