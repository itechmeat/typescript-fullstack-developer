export interface TaxRate {
  readonly country: string;
  readonly percent: number;
}

interface TaxServiceAnswer {
  country_code: string;
  rate: string;
}

export async function loadTaxRate(country: string): Promise<TaxRate> {
  const response = await fetch(`https://tax.example/rates/${encodeURIComponent(country)}`);
  if (!response.ok) throw new Error(`tax service: ${response.status}`);
  const answer = (await response.json()) as TaxServiceAnswer;
  return { country: answer.country_code, percent: Number(answer.rate) };
}
