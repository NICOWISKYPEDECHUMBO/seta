# Controle de Guias / Remessas (Vite)

Interface web para colar **GUIAS (detalhado)** e **SADT (status)**, cruzar por **Nº Guia**, e calcular **Total / Pago / Falta**.

## Rodar local
```bash
npm install
npm run dev
```

## Deploy Vercel
- Framework Preset: **Vite**
- Build: `npm run build`
- Output: `dist`

## Importação
- **GUIAS**: cola planilha/portal (TAB/Excel). O sistema tenta inferir **Guia**, **Remessa**, **Nome**, **Exame/Descrição**, **Valor**, **Fonte**, **Situação**.
- **SADT**: cola a lista; o sistema mostra **tudo** na tabela SADT e atualiza o status nas GUIAS.

## Semáforo
- 🟢 Pago
- 🟡 Em Auditoria
- 🔴 demais
