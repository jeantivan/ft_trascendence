/**
 * Sends a PDF to POST /api/orgs/<orgId>/resources (#415). Browser only.
 * Resolves to the HTTP status, or 0 if no answer arrived (network down, connection cut).
 *
 * XMLHttpRequest and not fetch: fetch does not report how much has been sent.
 */
export function uploadClubResource(
  orgId: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<number> {
  const body = new FormData();
  body.append("file", file);

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/orgs/${orgId}/resources`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    // loadend comes after an answer and after a failure alike, so the promise always ends
    xhr.onloadend = () => resolve(xhr.status);
    xhr.send(body);
  });
}
