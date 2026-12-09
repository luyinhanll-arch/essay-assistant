type GenerateText = (systemPrompt: string, userPrompt: string) => Promise<string>

export function splitDraftParagraphs(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').trim().split(/\n[\t ]*\n+/)
    .map(paragraph => paragraph.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
}

/** Only release a draft after its paragraph count matches the selected framework. */
export async function generateValidatedDraft(
  systemPrompt: string,
  userPrompt: string,
  paragraphCount: number,
  generate: GenerateText,
): Promise<string> {
  if (!Number.isInteger(paragraphCount) || paragraphCount < 1) {
    throw new Error('请至少保留一个框架段落')
  }

  const structureRule = `STRUCTURE REQUIREMENT: Write exactly ${paragraphCount} non-empty paragraphs. Framework item 1 maps to essay paragraph 1, item 2 to paragraph 2, and so on, in the given order. Never split, merge, reorder, omit, or add framework items. Include the opening and conclusion within the existing framework paragraphs; do not add a separate introduction or conclusion. Separate paragraphs with one blank line. Output only the essay body, with no title, headings, numbering, or commentary.`
  const prompt = `${userPrompt}\n\n${structureRule}`
  let draft = await generate(systemPrompt, prompt)
  let paragraphs = splitDraftParagraphs(draft)

  if (paragraphs.length !== paragraphCount) {
    draft = await generate(systemPrompt, `${prompt}\n\nThe previous draft has ${paragraphs.length} paragraphs, but exactly ${paragraphCount} are required. Rewrite it to match the numbered framework one-to-one. Redistribute the existing facts into their corresponding framework paragraphs without inventing new facts. Preserve the requested language and word limit. Return the complete corrected essay only.\n\n<previous_draft>\n${draft}\n</previous_draft>`)
    paragraphs = splitDraftParagraphs(draft)
  }

  if (paragraphs.length !== paragraphCount) {
    throw new Error(`初稿段落数与框架不一致（需要 ${paragraphCount} 段，实际 ${paragraphs.length} 段），自动纠正未成功，请重试`)
  }

  return paragraphs.join('\n\n')
}
