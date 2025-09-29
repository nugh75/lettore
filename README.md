# Lettore TTS

Applicazione full-stack che consente di caricare file di testo (`.txt`, `.md`, `.docx`, `.pdf`) o incollare contenuto manualmente e convertirlo in audio sfruttando provider di sintesi vocale (OpenAI, ElevenLabs, Edge TTS).

## Struttura del progetto
- `backend/`: API FastAPI che gestisce upload, estrazione del testo e invocazione dei provider TTS
- `frontend/`: interfaccia Node.js/Express con stile Argon Design System e player audio in-page

## Requisiti
- Python 3.11+
- Node.js 18+
- Credenziali valide per almeno un provider TTS (OpenAI, ElevenLabs o configurazione Edge TTS)

## Backend
1. Creare un ambiente virtuale ed installare le dipendenze:
   ```bash
   cd backend
   python -m venv .venv
   source .venv/bin/activate  # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   ```
2. Copiare il file di esempio delle variabili d'ambiente e valorizzarlo:
   ```bash
   cp .env.example .env
   ```
3. Avviare il server (porta di default: 8000):
   ```bash
   uvicorn app.main:app --reload --port 8000
   ```

### Variabili d'ambiente principali
- `OPENAI_API_KEY`, `OPENAI_TTS_MODEL`
- `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` (facoltativa: viene usata come default se impostata, altrimenti si sceglie automaticamente la prima voce disponibile)
- `EDGE_TTS_VOICE` (usato dal pacchetto `edge-tts`)
- `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` (per eventuali estensioni future)
- `TTS_MAX_CHUNK_CHARS` (default `1200`): dimensione massima dei segmenti di testo inviati al provider
- `TTS_MAX_CHUNKS` (default `10`): numero massimo di segmenti generati per una singola richiesta; impostare a `0` o valore negativo per disabilitare il limite
- `TTS_PRESETS` (JSON opzionale): per sovrascrivere o aggiungere template prompt predefiniti

Il backend espone:
- `GET /health` per verificare lo stato
- `GET /providers/metadata` per ottenere info su disponibilità, voci e modelli dei provider configurati
- `GET /providers/elevenlabs/voices` per recuperare l'elenco delle voci ElevenLabs disponibili (richiede la chiave API configurata)
- `POST /analyze` per calcolare in anticipo il numero di segmenti generati (stessa forma della richiesta di sintesi)
- `POST /synthesize` (risposta completa) e `POST /synthesize/stream` (risposta streaming JSONL) che accettano `multipart/form-data` con campi `provider`, `voice` (opzionale), `model` (opzionale), `text` (opzionale) e/o `file`

## Frontend
1. Installare le dipendenze ed avviare il server statico:
   ```bash
   cd frontend
   npm install
   BACKEND_BASE_URL=http://localhost:8000 npm start
   ```
2. L'interfaccia sarà disponibile su `http://localhost:3000`.

L'interfaccia carica automaticamente i metadati dal backend (`/providers/metadata`) e popola le liste di voci e modelli per ogni provider disponibile. È sempre possibile inserire manualmente voci o modelli personalizzati.

Ogni documento viene suddiviso in segmenti (in base a `TTS_MAX_CHUNK_CHARS` e `TTS_MAX_CHUNKS`): il backend invia i blocchi uno alla volta ai provider TTS e il frontend crea una playlist di clip audio per l'ascolto progressivo, evitando l'invio dell'intero file in un'unica richiesta.

Il lettore consente di:
- visualizzare da subito il testo completo e il numero di segmenti previsti (anche prima di scegliere il provider)
- interrompere la generazione in streaming
- navigare avanti/indietro tra i segmenti, modificare la velocità di riproduzione e scaricare i singoli audio (o tutti i segmenti)
- evidenziare il testo del segmento in riproduzione per seguire la lettura
- definire prompt personalizzati per OpenAI/ElevenLabs tramite template salvabili
- consultare la pagina "Lavori generati" (`history.html`) per scaricare o eliminare gli audio prodotti in precedenza
- ottenere un singolo MP3 combinato per ogni lavoro (scaricabile sia dalla pagina principale sia dalla cronologia)

## Esecuzione con Docker
1. Assicurarsi di avere Docker e Docker Compose installati.
2. Copiare e configurare le variabili d'ambiente del backend (`backend/.env`). Le chiavi TTS verranno iniettate nel container.
3. Avviare i servizi:
   ```bash
   docker compose up --build
   ```
4. Il backend sarà disponibile su `http://localhost:8000`, il frontend su `http://localhost:3000`.

Il volume `jobs-data` monta la cartella `/app/data/jobs` nel container backend in modo da conservare gli audio e i chunk prodotti (esportabili ad esempio su Dropbox o altri storage esterni).

Nel file `docker-compose.yml` il container frontend espone due variabili: `BACKEND_BASE_URL` (usata internamente) e `BACKEND_PUBLIC_URL` (l'URL che verrà fornito al browser). In locale mantenere `BACKEND_PUBLIC_URL=http://localhost:8000` garantisce che il browser chiami correttamente il backend.

Per arrestare ed eliminare i container:
```bash
docker compose down
```

## Flusso di lavoro
1. L'utente seleziona un file supportato oppure incolla del testo.
2. Sceglie il provider TTS e, se necessario, imposta voce o modello.
3. Il frontend invia la richiesta al backend (`/synthesize`).
4. Il backend estrae il testo, chiama il provider richiesto e restituisce l'audio codificato in Base64.
5. Il frontend crea un player HTML5 per l'ascolto e mostra un'anteprima del testo estratto.

## Estensioni suggerite
- Salvataggio dei file audio generati su storage locale o remoto
- Gestione delle credenziali tramite secret manager o vault
- Supporto aggiuntivo per documenti PDF o formati Office non DOCX
- Interfaccia multilingua e selezione automatica della voce in base alla lingua rilevata

## Note importanti
- I provider TTS richiedono credenziali attive e potrebbero applicare costi; controllare sempre termini e tariffazione.
- Il progetto non esegue controlli approfonditi sul contenuto dei file: evitare di caricare file non testuali.
- In ambienti di produzione si consiglia di limitare le origini CORS e fornire un gateway HTTPS.
