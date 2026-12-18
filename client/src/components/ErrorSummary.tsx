import React, { useEffect, useRef } from 'react';

export interface Problem {
  message: string;
  /** The field to move to when the message is chosen. */
  fieldId?: string;
}

interface ErrorSummaryProps {
  problems: Problem[];
}

// Shown above a form after a failed submit. It takes focus so a screen reader
// reads it at once, and each message links to the field it is about. The form
// keeps what was typed.
export const ErrorSummary: React.FC<ErrorSummaryProps> = ({ problems }) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (problems.length > 0) ref.current?.focus();
  }, [problems]);

  if (problems.length === 0) return null;

  const goTo = (event: React.MouseEvent, fieldId: string) => {
    const field = document.getElementById(fieldId);
    if (!field) return;
    event.preventDefault();
    field.focus();
  };

  return (
    <div ref={ref} tabIndex={-1} role="alert" aria-labelledby="error-summary-title" className="alert alert-error error-summary">
      <h3 id="error-summary-title" className="error-summary-title">There is a problem</h3>
      <ul>
        {problems.map((problem) => (
          <li key={problem.message}>
            {problem.fieldId ? (
              <a href={`#${problem.fieldId}`} onClick={(event) => goTo(event, problem.fieldId!)}>{problem.message}</a>
            ) : (
              problem.message
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};
