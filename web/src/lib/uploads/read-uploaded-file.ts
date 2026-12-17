// Reads the "file" field of a multipart upload, or answers why not (#23, #415).
// Shared by the avatar upload and the Club Resource upload: each route then checks
// the bytes with its own check (checkImage, checkPdf).

// Room for the multipart boundaries and part headers around the file itself
const FORM_OVERHEAD_BYTES = 64 * 1024;

// The File, or the error Response the route returns as it is
export async function readUploadedFile(request: Request, maxFileBytes: number): Promise<File | Response> {
  // formData() reads the whole body into memory: reject big requests before that.
  // With Node's HTTP/1.1 server the body is exactly Content-Length bytes, but that is
  // the runtime's behaviour, not a promise of this code: the hard cap belongs in NGINX
  // (client_max_body_size). The file inside can still lie; each route's check
  // (checkImage, checkPdf) checks its size.
  const contentLength = request.headers.get("content-length");
  if (contentLength === null) {
    return Response.json({ error: "Content-Length required" }, { status: 411 });
  }
  // HTTP allows only digits here. Number() alone would take "abc" (NaN, and NaN > limit
  // is false, so it would pass), "0x10", "1e3" or "-1".
  if (!/^\d+$/.test(contentLength)) {
    return Response.json({ error: "Invalid Content-Length" }, { status: 400 });
  }
  if (Number(contentLength) > maxFileBytes + FORM_OVERHEAD_BYTES) {
    return Response.json({ error: "File too large" }, { status: 413 });
  }

  // formData() also parses url-encoded forms, which cannot carry a file: only multipart.
  // The media type is what comes before "; boundary=...", and it is case-insensitive.
  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0].trim().toLowerCase();
  if (mediaType !== "multipart/form-data") {
    return Response.json({ error: "Expected multipart/form-data" }, { status: 415 });
  }

  // A cut-off or malformed body makes formData() throw a TypeError: the client's fault.
  // Anything else is ours, so it goes on to the logs as a 500.
  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    if (error instanceof TypeError) {
      return Response.json({ error: "Malformed form data" }, { status: 400 });
    }
    throw error;
  }
  const file = form.get("file");
  // get() returns null without the field, and a string for a text field
  if (!(file instanceof File)) {
    return Response.json({ error: "Missing file" }, { status: 400 });
  }
  return file;
}
