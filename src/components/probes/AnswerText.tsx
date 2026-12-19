export function AnswerText({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(\*\*[^*\n]+\*\*)/g)
        .map((part, i) => (i % 2 ? <strong key={i}>{part.slice(2, -2)}</strong> : part))}
    </>
  );
}
