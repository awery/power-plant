/** Fetch a saved plant from public/rbmk (see states.ts and `npm run build:states`). */
export async function fetchState(file: string): Promise<ArrayBuffer> {
  const response = await fetch(`${import.meta.env.BASE_URL}rbmk/${file}`);
  if (!response.ok) throw new Error(`Could not load the saved plant state ${file} (${response.status})`);
  return response.arrayBuffer();
}
