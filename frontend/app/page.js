"use client";

import { useEffect, useRef, useState } from "react";

const STORAGE_KEYS = {
  userId: "chef-agent-user-id",
  threadId: "chef-agent-thread-id",
  messages: "chef-agent-messages"
};

const starterPrompts = [
  {
    title: "Plan dinner from ingredients",
    prompt: "I have paneer, spinach, garlic, tomatoes, and rice. Suggest a complete dinner recipe with steps."
  },
  {
    title: "Healthy high-protein recipe",
    prompt: "Give me a high-protein lunch recipe under 30 minutes with estimated calories and macros."
  },
  {
    title: "Festival dessert idea",
    prompt: "Suggest a festive Indian dessert recipe for 6 people with a make-ahead plan."
  }
];

const urlPattern = /(https?:\/\/[^\s)]+)|(www\.[^\s)]+)/gi;

function createMessage(role, content, extras = {}) {
  return {
    role,
    content,
    imagePreview: extras.imagePreview || null,
    imageName: extras.imageName || null
  };
}

const welcomeMessage = createMessage(
  "assistant",
  "Tell me what you want to cook, what ingredients you have, or the kind of meal you need. I can help with recipes, substitutions, timings, and plating ideas."
);

function normalizeUrl(url) {
  return url.startsWith("http") ? url : `https://${url}`;
}

function createBrowserId(prefix) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => reject(new Error("Unable to read the selected image."));
    reader.readAsDataURL(file);
  });
}

function buildEndpoint() {
  const baseUrl = process.env.NEXT_PUBLIC_CHEF_API_URL;

  if (!baseUrl) {
    return null;
  }

  return `${baseUrl.replace(/\/$/, "")}/recipe`;
}

function parseSseBlock(block) {
  const lines = block.split("\n");
  let event = "message";
  const dataLines = [];

  for (const line of lines) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
      continue;
    }

    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (!dataLines.length) {
    return null;
  }

  try {
    return {
      event,
      data: JSON.parse(dataLines.join("\n"))
    };
  } catch {
    return null;
  }
}

function getYouTubeVideoId(url) {
  try {
    const parsedUrl = new URL(normalizeUrl(url));
    const hostname = parsedUrl.hostname.replace(/^www\./, "");

    if (hostname === "youtu.be") {
      return parsedUrl.pathname.slice(1) || null;
    }

    if (hostname === "youtube.com" || hostname === "m.youtube.com") {
      if (parsedUrl.pathname === "/watch") {
        return parsedUrl.searchParams.get("v");
      }

      const pathParts = parsedUrl.pathname.split("/").filter(Boolean);
      if (["shorts", "embed"].includes(pathParts[0])) {
        return pathParts[1] || null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

function extractVideoCards(text) {
  return text
    .split("\n")
    .map((line) => {
      const urls = line.match(urlPattern) || [];
      const url = urls[0];

      if (!url) {
        return null;
      }

      const videoId = getYouTubeVideoId(url);
      if (!videoId) {
        return null;
      }

      const label = line
        .replace(urlPattern, "")
        .replace(/^[-*\u2022\s]+/, "")
        .replace(/\s+/g, " ")
        .trim();

      return {
        videoId,
        url: normalizeUrl(url),
        label: label || "Watch on YouTube"
      };
    })
    .filter(Boolean)
    .filter(
      (card, index, cards) => index === cards.findIndex((item) => item.url === card.url)
    );
}

function isVideoOnlyLine(line) {
  const urls = line.match(urlPattern) || [];
  if (urls.length !== 1) {
    return false;
  }

  return getYouTubeVideoId(urls[0]) !== null && line.replace(urlPattern, "").trim() === "";
}

function filterRawVideoLines(text) {
  return text
    .split("\n")
    .filter((line) => !isVideoOnlyLine(line.trim()))
    .join("\n");
}

function stripStandaloneVideoListings(text) {
  const lines = text.split("\n");
  const filteredLines = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    const nextLine = (lines[index + 1] || "").trim();
    const hasVideoLinkNext = isVideoOnlyLine(nextLine);
    const looksLikeVideoLabel = /^[-*\u2022]\s+/.test(line) || /youtube/i.test(line);

    if (hasVideoLinkNext && looksLikeVideoLabel) {
      continue;
    }

    if (!isVideoOnlyLine(line)) {
      filteredLines.push(lines[index]);
    }
  }

  return filteredLines.join("\n");
}

function parseRecipeMessage(text) {
  const lines = text.split("\n").map((line) => line.trim());
  const hasRecipeShape =
    lines.some((line) => /^Recipe\s+\d+\s*:/i.test(line)) ||
    (lines.some((line) => /^(Ingredients|Key ingredients):?$/i.test(line)) &&
      lines.some((line) => /^Steps:?$/i.test(line)));

  if (!hasRecipeShape) {
    return null;
  }

  const intro = [];
  const recipes = [];
  let currentRecipe = {
    title: "",
    servings: "",
    notes: [],
    ingredients: [],
    steps: [],
    videos: []
  };
  let currentSection = "notes";
  let hasStartedRecipe = false;

  function flushRecipe() {
    if (
      currentRecipe.title ||
      currentRecipe.servings ||
      currentRecipe.notes.length ||
      currentRecipe.ingredients.length ||
      currentRecipe.steps.length ||
      currentRecipe.videos.length
    ) {
      recipes.push(currentRecipe);
    }

    currentRecipe = {
      title: "",
      servings: "",
      notes: [],
      ingredients: [],
      steps: [],
      videos: []
    };
    currentSection = "notes";
  }

  for (const line of lines) {
    if (!line) {
      continue;
    }

    if (/^Recipe\s+\d+\s*:/i.test(line)) {
      if (hasStartedRecipe) {
        flushRecipe();
      }

      hasStartedRecipe = true;
      currentRecipe.title = line;
      continue;
    }

    if (!hasStartedRecipe) {
      intro.push(line);
      continue;
    }

    if (
      !currentRecipe.title &&
      !/^Serv(?:e|es|ings):/i.test(line) &&
      !/^(Ingredients|Key ingredients|Steps):?$/i.test(line)
    ) {
      currentRecipe.title = line;
      continue;
    }

    if (/^Serv(?:e|es|ings):/i.test(line)) {
      currentRecipe.servings = line.replace(/^Serv(?:e|es|ings):\s*/i, "").trim();
      continue;
    }

    if (/^(Ingredients|Key ingredients):?$/i.test(line)) {
      currentSection = "ingredients";
      continue;
    }

    if (/^Steps:?$/i.test(line)) {
      currentSection = "steps";
      continue;
    }

    if (/^Video tutorials?/i.test(line) || /^Video options?/i.test(line)) {
      currentSection = "videos";
      continue;
    }

    if (currentSection === "videos") {
      const urls = line.match(urlPattern) || [];
      const url = urls[0];
      const videoId = url ? getYouTubeVideoId(url) : null;

      if (videoId) {
        currentRecipe.videos.push({
          videoId,
          url: normalizeUrl(url),
          label:
            line
              .replace(urlPattern, "")
              .replace(/^[-*\u2022\s]+/, "")
              .replace(/\s+/g, " ")
              .trim() || "Watch on YouTube"
        });
      }
      continue;
    }

    if (currentSection === "ingredients") {
      currentRecipe.ingredients.push(
        line.replace(/^[-*\u2022]\s*/, "").replace(/^\d+[\.\)]\s*/, "").trim()
      );
      continue;
    }

    if (currentSection === "steps") {
      currentRecipe.steps.push(line.replace(/^\d+[\.\)]\s*/, "").trim());
      continue;
    }

    currentRecipe.notes.push(line);
  }

  if (hasStartedRecipe) {
    flushRecipe();
  }

  return recipes.length ? { intro, recipes } : null;
}

function renderTextWithLinks(line, keyPrefix) {
  const matches = Array.from(line.matchAll(urlPattern));

  if (!matches.length) {
    return line;
  }

  const parts = [];
  let lastIndex = 0;

  for (const [index, match] of matches.entries()) {
    const url = match[0];
    const start = match.index ?? 0;
    const end = start + url.length;

    if (start > lastIndex) {
      parts.push(line.slice(lastIndex, start));
    }

    parts.push(
      <a
        key={`${keyPrefix}-link-${index}`}
        href={normalizeUrl(url)}
        target="_blank"
        rel="noreferrer"
        className="message-link"
      >
        {url}
      </a>
    );

    lastIndex = end;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }

  return parts;
}

function renderVideoCards(videoCards) {
  if (!videoCards.length) {
    return null;
  }

  return (
    <div className="video-card-grid">
      {videoCards.map((card) => (
        <a
          key={card.url}
          href={card.url}
          target="_blank"
          rel="noreferrer"
          className="video-card"
        >
          <img
            src={`https://img.youtube.com/vi/${card.videoId}/hqdefault.jpg`}
            alt={card.label}
          />
          <div className="video-card-copy">
            <strong>{card.label}</strong>
            <span>Open YouTube video</span>
          </div>
        </a>
      ))}
    </div>
  );
}

function renderRecipeLayout(recipeData, videoCards) {
  const { intro, recipes } = recipeData;

  return (
    <div className="message-content">
      {intro.length ? (
        <div className="recipe-intro">
          {intro.map((line, index) => (
            <p key={`intro-${index}`}>{line}</p>
          ))}
        </div>
      ) : null}
      <div className="recipe-stack">
        {recipes.map((recipe, index) => (
          <section key={`${recipe.title}-${index}`} className="recipe-panel">
            <div className="recipe-header">
              <div>
                <h3>{recipe.title || `Recipe ${index + 1}`}</h3>
                {recipe.notes.length ? (
                  <div className="recipe-notes">
                    {recipe.notes.map((note, noteIndex) => (
                      <p key={`${recipe.title}-note-${noteIndex}`}>{note}</p>
                    ))}
                  </div>
                ) : null}
              </div>
              {recipe.servings ? (
                <span className="recipe-servings">Serves {recipe.servings}</span>
              ) : null}
            </div>

            <div className="recipe-sections">
              {recipe.ingredients.length ? (
                <div className="recipe-section-card">
                  <h4>Ingredients</h4>
                  <ul className="recipe-list">
                    {recipe.ingredients.map((ingredient, ingredientIndex) => (
                      <li key={`${recipe.title}-ingredient-${ingredientIndex}`}>
                        {ingredient}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {recipe.steps.length ? (
                <div className="recipe-section-card">
                  <h4>Steps</h4>
                  <ol className="recipe-steps">
                    {recipe.steps.map((step, stepIndex) => (
                      <li key={`${recipe.title}-step-${stepIndex}`}>{step}</li>
                    ))}
                  </ol>
                </div>
              ) : null}

              {recipe.videos.length ? (
                <div className="recipe-section-card recipe-video-section">
                  <h4>Video Guide</h4>
                  {renderVideoCards(recipe.videos)}
                </div>
              ) : null}
            </div>
          </section>
        ))}
      </div>
      {!recipes.some((recipe) => recipe.videos.length) ? renderVideoCards(videoCards) : null}
    </div>
  );
}

function renderMessageContent(text) {
  const videoCards = extractVideoCards(text);
  const sanitizedText = filterRawVideoLines(text);
  const recipeData = parseRecipeMessage(sanitizedText);

  if (recipeData) {
    return renderRecipeLayout(recipeData, videoCards);
  }

  if (videoCards.length) {
    const remainingLines = stripStandaloneVideoListings(sanitizedText)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    return (
      <div className="message-content">
        {remainingLines.length ? (
          <div className="message-text">
            {remainingLines.map((line, index) => (
              <p key={`line-${index}`}>{renderTextWithLinks(line, `line-${index}`)}</p>
            ))}
          </div>
        ) : null}
        {renderVideoCards(videoCards)}
      </div>
    );
  }

  return (
    <div className="message-content">
      <div className="message-text">
        {sanitizedText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line, index) => (
            <p key={`line-${index}`}>{renderTextWithLinks(line, `line-${index}`)}</p>
          ))}
      </div>
    </div>
  );
}

function renderUserMessage(message) {
  const lines = message.content
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => line !== `Image: ${message.imageName}`);

  return (
    <div className="message-content">
      {message.imagePreview ? (
        <div className="user-attachment-block">
          <img src={message.imagePreview} alt={message.imageName || "Uploaded image"} />
          {message.imageName ? <span>{message.imageName}</span> : null}
        </div>
      ) : null}
      {lines.length ? (
        <div className="message-text">
          {lines.map((line, index) => (
            <p key={`user-line-${index}`}>{line}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function HomePage() {
  const [messages, setMessages] = useState([welcomeMessage]);
  const [input, setInput] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);
  const [selectedImagePreview, setSelectedImagePreview] = useState(null);
  const [error, setError] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isWaitingForStream, setIsWaitingForStream] = useState(false);
  const messageEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const userIdRef = useRef(null);
  const threadIdRef = useRef(null);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const storedUserId = window.localStorage.getItem(STORAGE_KEYS.userId);
    const storedThreadId = window.localStorage.getItem(STORAGE_KEYS.threadId);
    const storedMessages = window.localStorage.getItem(STORAGE_KEYS.messages);

    const userId = storedUserId || createBrowserId("user");
    const threadId = storedThreadId || createBrowserId("thread");

    userIdRef.current = userId;
    threadIdRef.current = threadId;

    if (!storedUserId) {
      window.localStorage.setItem(STORAGE_KEYS.userId, userId);
    }

    if (!storedThreadId) {
      window.localStorage.setItem(STORAGE_KEYS.threadId, threadId);
    }

    if (!storedMessages) {
      return;
    }

    try {
      const parsedMessages = JSON.parse(storedMessages);

      if (
        Array.isArray(parsedMessages) &&
        parsedMessages.every(
          (message) =>
            message &&
            typeof message === "object" &&
            typeof message.role === "string" &&
            typeof message.content === "string"
        )
      ) {
        setMessages(
          parsedMessages.length
            ? parsedMessages.map((message) => createMessage(message.role, message.content, message))
            : [welcomeMessage]
        );
      }
    } catch {
      window.localStorage.removeItem(STORAGE_KEYS.messages);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    window.localStorage.setItem(STORAGE_KEYS.messages, JSON.stringify(messages));
  }, [messages]);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!selectedImage) {
      setSelectedImagePreview(null);
      return undefined;
    }

    const objectUrl = URL.createObjectURL(selectedImage);
    setSelectedImagePreview(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedImage]);

  function ensureAssistantPlaceholder() {
    setMessages((current) => {
      if (current.at(-1)?.role === "assistant") {
        return current;
      }

      return [...current, createMessage("assistant", "")];
    });
  }

  function appendAssistantToken(text) {
    setMessages((current) => {
      const next = [...current];
      const lastMessage = next.at(-1);

      if (!lastMessage || lastMessage.role !== "assistant") {
        next.push(createMessage("assistant", text));
        return next;
      }

      next[next.length - 1] = {
        ...lastMessage,
        content: `${lastMessage.content}${text}`
      };

      return next;
    });
  }

  async function sendMessage(promptText) {
    const content = promptText.trim();

    if ((!content && !selectedImage) || isSending) {
      return;
    }

    const endpoint = buildEndpoint();

    if (!endpoint) {
      setError("Set NEXT_PUBLIC_CHEF_API_URL in your Vercel project or local .env file.");
      return;
    }

    const imagePreview = selectedImage ? await fileToDataUrl(selectedImage) : null;
    const userSummary = [content, selectedImage ? `Image: ${selectedImage.name}` : null]
      .filter(Boolean)
      .join("\n");
    const nextMessages = [
      ...messages,
      createMessage("user", userSummary, {
        imagePreview,
        imageName: selectedImage?.name || null
      })
    ];

    setError("");
    setMessages(nextMessages);
    setInput("");
    setIsSending(true);
    setIsWaitingForStream(true);

    try {
      const formData = new FormData();

      if (content) {
        formData.append("query", content);
      }

      if (selectedImage) {
        formData.append("img", selectedImage);
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "x-user-id": userIdRef.current || "",
          "x-thread-id": threadIdRef.current || ""
        },
        body: formData
      });

      if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}`);
      }

      if (!response.body) {
        throw new Error("The backend did not return a readable stream.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();

        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";

        for (const block of blocks) {
          const parsed = parseSseBlock(block);

          if (!parsed) {
            continue;
          }

          if (parsed.event === "token" && typeof parsed.data?.text === "string") {
            setIsWaitingForStream(false);
            ensureAssistantPlaceholder();
            appendAssistantToken(parsed.data.text);
          }

          if (parsed.event === "complete" && typeof parsed.data?.text === "string") {
            setIsWaitingForStream(false);
            ensureAssistantPlaceholder();
            setMessages((current) => {
              const next = [...current];
              const lastMessage = next.at(-1);

              if (!lastMessage || lastMessage.role !== "assistant") {
                next.push(createMessage("assistant", parsed.data.text));
                return next;
              }

              next[next.length - 1] = {
                ...lastMessage,
                content: parsed.data.text || lastMessage.content
              };

              return next;
            });
          }

          if (parsed.event === "error") {
            setIsWaitingForStream(false);
            throw new Error(parsed.data?.detail || "Recipe generation failed.");
          }
        }
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to reach the chef agent backend."
      );
    } finally {
      setIsWaitingForStream(false);
      setSelectedImage(null);
      setSelectedImagePreview(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setIsSending(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    void sendMessage(input);
  }

  const hasConversation = messages.length > 1;

  return (
    <main className="page-shell">
      <header className="topbar">
        <div className="brand-row">
          <div>
            <p className="brand-kicker">Chef Agent</p>
            <p className="brand-subtitle">Recipes, meal plans, substitutions</p>
          </div>
        </div>
      </header>

      <section className={`center-stage ${hasConversation ? "conversation-mode" : ""}`}>
        {!hasConversation ? (
          <>
            <div className="hero-copy">
              <p className="eyebrow">Hi there</p>
              <h1>What would you like to cook?</h1>
              <p className="hero-description">
                Use a starter prompt below or ask for any recipe, ingredient swap,
                macro-friendly meal, or dinner plan based on what you already have.
              </p>
            </div>

            <div className="starter-grid">
              {starterPrompts.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  className="starter-card"
                  onClick={() => void sendMessage(item.prompt)}
                >
                  <span>{item.title}</span>
                  <small>{item.prompt}</small>
                </button>
              ))}
            </div>
          </>
        ) : null}

        {hasConversation ? (
          <section className="chat-feed">
            {messages.map((message, index) => (
              <article
                key={`${message.role}-${index}`}
                className={`message-bubble ${message.role === "user" ? "user" : "assistant"}`}
              >
                {message.role === "user"
                  ? renderUserMessage(message)
                  : renderMessageContent(message.content)}
              </article>
            ))}
            {isWaitingForStream ? (
              <article className="message-bubble assistant loading-bubble" aria-live="polite">
                <div className="loading-dots" aria-label="Loading response">
                  <span />
                  <span />
                  <span />
                </div>
              </article>
            ) : null}
            <div ref={messageEndRef} />
          </section>
        ) : null}

        <form
          className={`composer ${hasConversation ? "composer-docked" : ""}`}
          onSubmit={handleSubmit}
        >
          <div className="composer-shell">
            <button
              type="button"
              className="composer-icon"
              aria-label="Attach ingredient image"
              onClick={() => fileInputRef.current?.click()}
            >
              +
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="file-input"
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                setSelectedImage(file);
              }}
            />
            <div className="composer-main">
              {selectedImagePreview ? (
                <div className="composer-attachment">
                  <div className="composer-attachment-thumb">
                    <img src={selectedImagePreview} alt={selectedImage?.name || "Selected image"} />
                    <button
                      type="button"
                      className="composer-attachment-remove"
                      aria-label="Remove selected image"
                      onClick={() => {
                        setSelectedImage(null);
                        setSelectedImagePreview(null);
                        if (fileInputRef.current) {
                          fileInputRef.current.value = "";
                        }
                      }}
                    >
                      x
                    </button>
                  </div>
                </div>
              ) : null}
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void sendMessage(input);
                  }
                }}
                rows={1}
                placeholder="Ask for a recipe, substitutions, macros, or a meal plan"
              />
            </div>
            <button type="submit" disabled={isSending} aria-label="Send message">
              <span aria-hidden="true">&rarr;</span>
            </button>
          </div>
        </form>
        {error ? <p className="error-banner">{error}</p> : null}
      </section>
    </main>
  );
}
