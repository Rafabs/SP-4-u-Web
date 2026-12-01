import { writeFileSync, mkdirSync } from "fs";

const API_URL = "https://ccm.artesp.sp.gov.br/metroferroviario/api/status/";
const API_KEY = process.env.CCM_API;

const OUT_PATH = "public/data/status-linhas.json";
const MANIFEST = "public/data/status-manifest.json";
const REQUEST_TIMEOUT_MS = 15000;

try {
  console.log("[fetch-status] Buscando API ARTESP...");

  if (!API_KEY || !API_KEY.trim()) {
    throw new Error(
      "CCM_API não encontrada ou vazia. Configure o secret CCM_API; não será publicado o snapshot local potencialmente desatualizado."
    );
  }

  console.log("[fetch-status] CCM_API carregada:", !!API_KEY);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(API_URL, {
      headers: {
        Authorization: `Api-Key ${API_KEY.trim()}`
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  console.log("[fetch-status] HTTP:", res.status);
  console.log("[fetch-status] API terms:", res.headers.get("X-API-Terms-Version") ?? "header indisponível");
  console.log("[fetch-status] Data license:", res.headers.get("X-Data-License") ?? "header indisponível");
  console.log("[fetch-status] Requests remaining:", res.headers.get("X-RateLimit-Remaining") ?? "header indisponível");

  if (!res.ok) {
    const body = await res.text();
    console.error("[fetch-status] Resposta da API:");
    console.error(body);

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        "Credencial ARTESP inválida, expirada ou sem autorização. O deploy foi interrompido para não publicar o snapshot local."
      );
    }

    const retryAfter = res.headers.get("Retry-After");
    throw new Error(`HTTP ${res.status}${retryAfter ? `; Retry-After: ${retryAfter}s` : ""}`);
  }

  const responseData = await res.json();
  if (!Array.isArray(responseData.empresas)) {
    throw new Error("Resposta da API inválida: campo empresas ausente ou inválido.");
  }

  // A API agora cobre apenas empresas e linhas sob fiscalização da ARTESP.
  // Filtra novamente antes de publicar para não redistribuir dados fora desse escopo.
  const empresas = responseData.empresas
    .filter((empresa) => empresa.fiscalizacao_artesp === true)
    .map((empresa) => ({
      ...empresa,
      linhas: Array.isArray(empresa.linhas)
        ? empresa.linhas.filter((linha) => linha.ativa !== false)
        : [],
    }))
    .filter((empresa) => empresa.linhas.length > 0);

  if (empresas.length === 0) {
    throw new Error("A resposta não contém linhas ativas sob fiscalização da ARTESP.");
  }

  const data = {
    ...responseData,
    meta: {
      ...responseData.meta,
      total_empresas: empresas.length,
      total_linhas: empresas.reduce((total, empresa) => total + empresa.linhas.length, 0),
    },
    empresas,
  };

  mkdirSync("public/data", { recursive: true });

  writeFileSync(
    OUT_PATH,
    JSON.stringify(data, null, 2),
    "utf-8"
  );

  writeFileSync(
    MANIFEST,
    JSON.stringify({ t: Date.now() }, null, 2),
    "utf-8"
  );

  console.log(
    `[fetch-status] Salvo em ${OUT_PATH} — ${
      data.meta?.total_linhas ?? "?"
    } linhas`
  );

} catch (err) {
  console.error("[fetch-status] Erro:", err);

  // Mantém o último JSON válido
  process.exit(1);
}
