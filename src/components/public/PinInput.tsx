"use client";

import { clsx } from "clsx";
import { useRef } from "react";

export function PinInput({ value, onChange, disabled = false }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const digits = value.padEnd(4, " ").slice(0, 4).split("");
  return (
    <div className="grid min-w-0 gap-2">
      <label htmlFor="employee-pin" className="text-sm font-bold text-slate-700">PIN</label>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        onClick={() => {
          // Tocar nos quadrados limpa o PIN para que o funcionário possa digitar o próprio.
          onChange("");
          inputRef.current?.focus();
        }}
        className="grid min-w-0 grid-cols-4 gap-2"
      >
        {digits.map((digit, index) => (
          <div
            key={index}
            className={clsx(
              "grid aspect-square min-w-0 place-items-center rounded-2xl border bg-white text-xl font-black shadow-sm transition",
              digit.trim() ? "border-brand-500 text-brand-800 ring-4 ring-brand-100" : "border-slate-200 text-slate-300"
            )}
          >
            {digit.trim() ? "•" : ""}
          </div>
        ))}
      </button>
      {/*
        Um único campo. type="password" + autoComplete="new-password" impede que o
        navegador preencha o PIN salvo de outro funcionário no mesmo aparelho.
        Ao focar, o conteúdo é selecionado: o próximo dígito digitado substitui o PIN
        anterior em vez de ser ignorado pelo limite de 4 dígitos.
      */}
      <input
        ref={inputRef}
        id="employee-pin"
        name="employee-pin"
        disabled={disabled}
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={4}
        autoComplete="new-password"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore="true"
        value={value}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 4))}
        placeholder="Digite os 4 números"
        type="password"
        className="min-h-11 w-full min-w-0 rounded-2xl border border-slate-200 bg-slate-50 px-4 text-center text-lg font-black tracking-[0.22em] text-slate-900 outline-none transition placeholder:tracking-normal placeholder:text-sm placeholder:font-semibold focus:border-brand-500 focus:bg-white focus:ring-4 focus:ring-brand-100"
      />
      {value.length === 4 ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
          className="justify-self-end text-xs font-bold text-brand-700 underline underline-offset-2"
        >
          Apagar PIN
        </button>
      ) : null}
    </div>
  );
}
