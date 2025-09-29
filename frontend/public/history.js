const statusBanner = document.getElementById("history-status");
const jobsContainer = document.getElementById("jobs-container");

let backendBaseUrl = "http://localhost:8000";

async function loadConfig() {
  try {
    const response = await fetch("/config.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.backendBaseUrl) {
      backendBaseUrl = String(data.backendBaseUrl).replace(/\/$/, "");
    }
  } catch (error) {
    console.warn("Impossibile leggere la configurazione", error);
  }
}

function renderJobs(jobs) {
  if (!jobsContainer) return;
  jobsContainer.innerHTML = "";

  if (!jobs || jobs.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "Nessun lavoro disponibile.";
    jobsContainer.appendChild(empty);
    return;
  }

  jobs.forEach((job) => {
    const card = document.createElement("div");
    card.className = "card shadow border-0 mb-4";

    const body = document.createElement("div");
    body.className = "card-body";

    const header = document.createElement("div");
    header.className = "d-flex justify-content-between align-items-start flex-wrap gap-2";

    const title = document.createElement("div");
    const statusBadge = job.status === "completed"
      ? "badge badge-success"
      : job.status === "cancelled" ? "badge badge-warning" : "badge badge-danger";
    title.innerHTML = `<h5 class="mb-1">${job.provider || "Sconosciuto"} <span class="${statusBadge}">${job.status || ""}</span></h5>`;
    const meta = document.createElement("p");
    const createdAt = job.created_at ? new Date(job.created_at).toLocaleString() : "";
    const promptSnippet = job.prompt ? ` • Prompt: ${truncate(job.prompt, 80)}` : "";
    const languageSnippet = job.language ? ` • Lingua: ${job.language}` : "";
    meta.className = "text-sm text-muted mb-0";
    meta.textContent = `${createdAt} • Voce: ${job.voice || "default"} • Modello: ${job.model || "default"}${promptSnippet}${languageSnippet}`;
    title.appendChild(meta);

    const actions = document.createElement("div");
    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-sm btn-outline-danger";
    deleteBtn.textContent = "Elimina";
    deleteBtn.addEventListener("click", () => {
      if (window.confirm("Eliminare questo lavoro?")) {
        void deleteJob(job.id);
      }
    });
    actions.appendChild(deleteBtn);

    header.appendChild(title);

    if (job.combined_download_path) {
      const combinedLink = document.createElement("a");
      combinedLink.className = "btn btn-sm btn-outline-primary mr-2";
      combinedLink.textContent = "Scarica audio completo";
      combinedLink.href = `${backendBaseUrl}${job.combined_download_path}`;
      combinedLink.download = job.combined_filename || `combined-${job.id}.mp3`;
      actions.appendChild(combinedLink);
    }

    header.appendChild(actions);
    body.appendChild(header);

    const preview = document.createElement("p");
    preview.className = "text-sm mt-3";
    preview.textContent = job.text_preview || "";
    body.appendChild(preview);

    if (Array.isArray(job.segments) && job.segments.length > 0) {
      const list = document.createElement("ul");
      list.className = "segments-list mt-3";
      job.segments.forEach((segment) => {
        const item = document.createElement("li");
        item.className = "segments-list__item";

        const metaDiv = document.createElement("div");
        metaDiv.className = "segments-list__meta";
        const titleSeg = document.createElement("strong");
        titleSeg.textContent = `Segmento ${segment.index}`;
        metaDiv.appendChild(titleSeg);

        const details = document.createElement("span");
        details.textContent = `${segment.character_count || 0} caratteri`;
        metaDiv.appendChild(details);

        if (segment.text_preview) {
          const excerpt = document.createElement("span");
          excerpt.className = "segments-list__excerpt";
          excerpt.textContent = segment.text_preview;
          metaDiv.appendChild(excerpt);
        }

        const actionsSeg = document.createElement("div");
        actionsSeg.className = "segments-list__actions";
        const download = document.createElement("a");
        download.textContent = "Scarica";
        download.href = `${backendBaseUrl}${segment.download_path}`;
        download.download = segment.filename || `segmento-${segment.index}.mp3`;
        actionsSeg.appendChild(download);

        item.appendChild(metaDiv);
        item.appendChild(actionsSeg);
        list.appendChild(item);
      });
      body.appendChild(list);
    }

    card.appendChild(body);
    jobsContainer.appendChild(card);
  });
}

function truncate(value, max) {
  if (!value) return "";
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

async function fetchJobs() {
  try {
    const response = await fetch(`${backendBaseUrl}/jobs`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    renderJobs(payload.jobs || []);
    if (statusBanner) {
      statusBanner.classList.add("d-none");
    }
  } catch (error) {
    console.error(error);
    if (statusBanner) {
      statusBanner.classList.remove("alert-info");
      statusBanner.classList.add("alert-danger");
      statusBanner.textContent = `Errore nel caricamento: ${error.message}`;
    }
  }
}

async function deleteJob(jobId) {
  try {
    const response = await fetch(`${backendBaseUrl}/jobs/${jobId}`, {
      method: "DELETE",
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await fetchJobs();
  } catch (error) {
    console.error(error);
    window.alert(`Impossibile eliminare il lavoro: ${error.message}`);
  }
}

(async function bootstrap() {
  await loadConfig();
  await fetchJobs();
})();
