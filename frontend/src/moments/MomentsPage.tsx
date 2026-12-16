import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  ArrowDown,
  ArrowUpRight,
  Bookmark,
  Check,
  Copy,
  Film,
  Globe,
  Grid2X2,
  Heart,
  ImagePlus,
  LockKeyhole,
  LoaderCircle,
  MapPin,
  MessageCircle,
  Plus,
  Send,
  Share2,
  Store,
  Trash2,
  X,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import "./moments.css";

type Profile = {
  owner_id: string;
  slug: string;
  display_name: string;
  bio: string;
  public_phone: string;
  public_whatsapp: string;
  public_email: string;
  public_location: string;
  contact_form_enabled: boolean;
};

type ContactMessage = {
  message_id: string;
  shopper_name: string;
  shopper_email: string;
  body: string;
  status: "new" | "handled";
  created_at: string;
};

type Media = {
  id: string;
  post_id: string;
  media_type: "image" | "video";
  mime_type: string;
  file_name: string;
  file_size_bytes: number;
  display_order: number;
  storage_path: string | null;
  public_storage_path: string | null;
};

type Post = {
  id: string;
  caption: string;
  visibility: "private" | "public";
  status: "draft" | "published" | "archived";
  created_at: string;
  published_at: string | null;
  media: Media[];
};

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const videoTypes = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const maxPostFiles = 10;
const privateBucket = "owner-moments-private";
const publicBucket = "owner-moments-public";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function friendlyDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;
}

function publicPageUrl(slug: string) {
  const storefrontUrl = import.meta.env.VITE_STOREFRONT_URL?.replace(/\/+$/, "");
  if (storefrontUrl) {
    return `${storefrontUrl}/shop/${encodeURIComponent(slug)}`;
  }
  return `${window.location.origin}/moments/${encodeURIComponent(slug)}`;
}

function isMissingPublicLocationColumn(error: { code: string; message: string }) {
  return (
    error.message.includes("public_location") &&
    (error.code === "42703" || error.code === "PGRST204")
  );
}

async function invokeFunction(
  name: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw new Error(error.message);
  if (!isRecord(data)) throw new Error("The media service returned an invalid response.");
  if (typeof data.error === "string") throw new Error(data.error);
  return data;
}

function publicStorageUrl(path: string | null) {
  if (!supabase || !path) return null;
  return supabase.storage.from(publicBucket).getPublicUrl(path).data.publicUrl;
}

function mediaExtension(mimeType: string) {
  switch (mimeType) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
    case "video/quicktime":
      return "mov";
    default:
      throw new Error("This media format is not supported.");
  }
}

async function uploadPublicCopy(
  ownerId: string,
  postId: string,
  media: Media,
  file: Blob,
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (!media.storage_path) {
    throw new Error("This saved file is not in Supabase Storage. Delete and re-create the draft.");
  }

  const path = `${ownerId}/${postId}/${media.id}.${mediaExtension(media.mime_type)}`;
  const { error: updateError } = await supabase
    .from("owner_moment_media")
    .update({ public_storage_path: path })
    .eq("id", media.id)
    .eq("post_id", postId);
  if (updateError) throw updateError;

  const { error: uploadError } = await supabase.storage
    .from(publicBucket)
    .upload(path, file, {
      cacheControl: "3600",
      contentType: media.mime_type,
      upsert: true,
    });
  if (uploadError) throw uploadError;
}

async function publishSavedPost(ownerId: string, post: Post) {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (!post.media.length) throw new Error("Add at least one photo or video before publishing.");

  try {
    for (const media of post.media) {
      if (!media.storage_path) {
        throw new Error("A saved file is missing from Supabase Storage. Delete and re-create this draft.");
      }
      const { data: original, error: downloadError } = await supabase.storage
        .from(privateBucket)
        .download(media.storage_path);
      if (downloadError) throw downloadError;
      await uploadPublicCopy(ownerId, post.id, media, original);
    }
    const { error } = await supabase.rpc("publish_owner_moment_post", {
      p_post_id: post.id,
    });
    if (error) throw error;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "The post could not be published.";
    try {
      await invokeFunction("moments-make-private", { postId: post.id });
    } catch (cleanupError) {
      throw new Error(
        `${message} A public media copy could not be removed: ${
          cleanupError instanceof Error ? cleanupError.message : "Unknown cleanup error."
        }`,
      );
    }
    throw new Error(`${message} The post is private again.`);
  }
}

export function MomentsPage({
  ownerId,
  ownerName,
}: {
  ownerId: string;
  ownerName: string;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [slug, setSlug] = useState(`shop-${ownerId.slice(0, 8)}`);
  const [displayName, setDisplayName] = useState(ownerName);
  const [bio, setBio] = useState("");
  const [publicPhone, setPublicPhone] = useState("");
  const [publicWhatsApp, setPublicWhatsApp] = useState("");
  const [publicEmail, setPublicEmail] = useState("");
  const [publicLocation, setPublicLocation] = useState("");
  const [locationFieldAvailable, setLocationFieldAvailable] = useState(false);
  const [contactFormEnabled, setContactFormEnabled] = useState(false);
  const [posts, setPosts] = useState<Post[]>([]);
  const [contactMessages, setContactMessages] = useState<ContactMessage[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [pageView, setPageView] = useState<"dashboard" | "create" | "posts" | "messages">("dashboard");
  const [activeLibrary, setActiveLibrary] = useState<"published" | "drafts">("published");
  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const draftPosts = useMemo(
    () => posts.filter((post) => post.status === "draft"),
    [posts],
  );
  const publishedPosts = useMemo(
    () => posts.filter((post) => post.status === "published"),
    [posts],
  );
  const recentPosts = posts
    .filter((post) => post.status === "published" || post.status === "draft")
    .slice(0, 3);
  const recentMessages = [...contactMessages]
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
    .slice(0, 3);
  const unreadMessages = contactMessages.filter((message) => message.status === "new").length;
  const filePreviews = useMemo(
    () => files.map((file) => ({ file, url: URL.createObjectURL(file) })),
    [files],
  );
  useEffect(
    () => () => filePreviews.forEach(({ url }) => URL.revokeObjectURL(url)),
    [filePreviews],
  );

  const reload = useCallback(async () => {
    const client = supabase;
    if (!client) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const loadProfile = async (): Promise<Profile | null> => {
        const result = await client
          .from("owner_moment_profiles")
          .select("owner_id,slug,display_name,bio,public_phone,public_whatsapp,public_email,public_location,contact_form_enabled")
          .eq("owner_id", ownerId)
          .maybeSingle();
        if (!result.error) {
          setLocationFieldAvailable(true);
          return result.data as Profile | null;
        }
        if (!isMissingPublicLocationColumn(result.error)) throw result.error;

        setLocationFieldAvailable(false);
        const legacyResult = await client
          .from("owner_moment_profiles")
          .select("owner_id,slug,display_name,bio,public_phone,public_whatsapp,public_email,contact_form_enabled")
          .eq("owner_id", ownerId)
          .maybeSingle();
        if (legacyResult.error) throw legacyResult.error;
        return legacyResult.data as Profile | null;
      };
      const [currentProfile, postResult, messageResult] = await Promise.all([
        loadProfile(),
        client
          .from("owner_moment_posts")
          .select("id,caption,visibility,status,created_at,published_at")
          .eq("owner_id", ownerId)
          .order("created_at", { ascending: false }),
        client.rpc("get_owner_moment_contact_messages"),
      ]);
      if (postResult.error) throw postResult.error;
      if (messageResult.error) throw messageResult.error;

      const postRows = (postResult.data ?? []) as Omit<Post, "media">[];
      const mediaResult = postRows.length
        ? await client
            .from("owner_moment_media")
            .select(
              "id,post_id,media_type,mime_type,file_name,file_size_bytes,display_order,storage_path,public_storage_path",
            )
            .eq("owner_id", ownerId)
            .order("display_order", { ascending: true })
        : { data: [], error: null };
      if (mediaResult.error) throw mediaResult.error;
      const mediaByPost = new Map<string, Media[]>();
      for (const media of (mediaResult.data ?? []) as Media[]) {
        const existing = mediaByPost.get(media.post_id) ?? [];
        existing.push(media);
        mediaByPost.set(media.post_id, existing);
      }

      setProfile(currentProfile);
      setContactMessages((messageResult.data ?? []) as ContactMessage[]);
      if (currentProfile) {
        setSlug(currentProfile.slug);
        setDisplayName(currentProfile.display_name);
        setBio(currentProfile.bio);
        setPublicPhone(currentProfile.public_phone ?? "");
        setPublicWhatsApp(currentProfile.public_whatsapp ?? "");
        setPublicEmail(currentProfile.public_email ?? "");
        setPublicLocation(currentProfile.public_location ?? "");
        setContactFormEnabled(currentProfile.contact_form_enabled ?? false);
      } else {
        setPublicLocation("");
      }
      setPosts(
        postRows.map((post) => ({ ...post, media: mediaByPost.get(post.id) ?? [] })),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not load your Moments page.",
      );
    } finally {
      setLoading(false);
    }
  }, [ownerId]);

  useEffect(() => {
    let active = true;
    const timerId = window.setTimeout(() => {
      if (active) void reload();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timerId);
    };
  }, [reload]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const normalizedSlug = slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    setBusy("profile");
    setLinkCopied(false);
    setErrorMessage("");
    try {
      const profileValues = {
        owner_id: ownerId,
        slug: normalizedSlug,
        display_name: displayName.trim(),
        bio: bio.trim(),
        public_phone: publicPhone.trim(),
        public_whatsapp: publicWhatsApp.trim(),
        public_email: publicEmail.trim(),
        contact_form_enabled: contactFormEnabled,
        updated_at: new Date().toISOString(),
      };
      let updatedProfile: Profile;
      if (locationFieldAvailable) {
        const result = await supabase
          .from("owner_moment_profiles")
          .upsert(
            { ...profileValues, public_location: publicLocation.trim() },
            { onConflict: "owner_id" },
          )
          .select("owner_id,slug,display_name,bio,public_phone,public_whatsapp,public_email,public_location,contact_form_enabled")
          .single();
        if (result.error) throw result.error;
        updatedProfile = result.data as Profile;
      } else {
        const result = await supabase
          .from("owner_moment_profiles")
          .upsert(profileValues, { onConflict: "owner_id" })
          .select("owner_id,slug,display_name,bio,public_phone,public_whatsapp,public_email,contact_form_enabled")
          .single();
        if (result.error) throw result.error;
        updatedProfile = { ...(result.data as Profile), public_location: "" };
      }
      setProfile(updatedProfile);
      setPublicLocation(updatedProfile.public_location ?? "");
      setProfileOpen(false);
      setNotice("Your public page details are saved.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not save your public page.",
      );
    } finally {
      setBusy("");
    }
  }

  async function copyPublicPageLink() {
    if (!profile) return;
    setLinkCopied(false);
    setErrorMessage("");
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is not available in this browser.");
      }
      await navigator.clipboard.writeText(publicPageUrl(profile.slug));
      setLinkCopied(true);
      setNotice("Public page link copied.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? `Could not copy the public page link: ${error.message}` : "Could not copy the public page link.",
      );
    }
  }

  function acceptFiles(chosen: File[]) {
    if (!chosen.length) return;
    if (chosen.length > maxPostFiles) {
      setErrorMessage(`Choose up to ${maxPostFiles} photos for one post.`);
      return;
    }
    const hasVideo = chosen.some((file) => videoTypes.has(file.type));
    if (
      chosen.some((file) => !imageTypes.has(file.type) && !videoTypes.has(file.type)) ||
      (hasVideo && (chosen.length !== 1 || !videoTypes.has(chosen[0].type))) ||
      chosen.some(
        (file) =>
          file.size >
          (videoTypes.has(file.type) ? 100 : 15) * 1024 * 1024,
      )
    ) {
      setErrorMessage(
        "Use JPG, PNG, or WebP photos up to 15 MB, or one MP4, WebM, or MOV video up to 100 MB.",
      );
      return;
    }
    setErrorMessage("");
    setFiles(chosen);
  }

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    acceptFiles(chosen);
  }

  async function uploadFile(postId: string, file: File, displayOrder: number) {
    if (!supabase) throw new Error("Supabase is not configured.");
    const mediaId = crypto.randomUUID();
    const storagePath = `${ownerId}/${postId}/${mediaId}.${mediaExtension(file.type)}`;
    const { error: uploadError } = await supabase.storage
      .from(privateBucket)
      .upload(storagePath, file, {
        cacheControl: "3600",
        contentType: file.type,
        upsert: false,
      });
    if (uploadError) throw uploadError;

    const { data: media, error: insertError } = await supabase
      .from("owner_moment_media")
      .insert({
        id: mediaId,
        owner_id: ownerId,
        post_id: postId,
        media_type: videoTypes.has(file.type) ? "video" : "image",
        mime_type: file.type,
        file_name: file.name.slice(0, 255),
        file_size_bytes: file.size,
        display_order: displayOrder,
        storage_path: storagePath,
      })
      .select(
        "id,post_id,media_type,mime_type,file_name,file_size_bytes,display_order,storage_path,public_storage_path",
      )
      .single();
    if (insertError) {
      const { error: cleanupError } = await supabase.storage
        .from(privateBucket)
        .remove([storagePath]);
      if (cleanupError) {
        throw new Error(
          `${insertError.message} The uploaded private file could not be removed: ${cleanupError.message}`,
        );
      }
      throw insertError;
    }

    if (visibility === "public") {
      await uploadPublicCopy(ownerId, postId, media as Media, file);
    }
  }

  async function createPost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !profile) {
      setErrorMessage("Save your public page details before creating a post.");
      return;
    }
    if (!files.length) {
      setErrorMessage("Choose at least one photo or video.");
      return;
    }
    setBusy("post");
    setNotice("");
    setErrorMessage("");
    const { data: post, error: postError } = await supabase
      .from("owner_moment_posts")
      .insert({
        owner_id: ownerId,
        caption: caption.trim(),
        visibility,
        status: "draft",
      })
      .select("id")
      .single();
    if (postError) {
      setErrorMessage(postError.message);
      setBusy("");
      return;
    }
    try {
      for (const [index, file] of files.entries()) {
        await uploadFile(post.id, file, index);
      }
      if (visibility === "public") {
        const { error } = await supabase.rpc("publish_owner_moment_post", {
          p_post_id: post.id,
        });
        if (error) throw error;
      }
      setCaption("");
      setFiles([]);
      setVisibility("private");
      setPageView("dashboard");
      setNotice(
        visibility === "public"
          ? "Your post is live on the public Fashion Connect storefront."
          : "Saved privately to your page for a future repost.",
      );
      await reload();
    } catch (error) {
      let cleanupWarning = "";
      if (visibility === "public") {
        try {
          await invokeFunction("moments-make-private", { postId: post.id });
        } catch (cleanupError) {
          cleanupWarning =
            ` A public copy may need cleanup: ${
              cleanupError instanceof Error
                ? cleanupError.message
                : "Unknown cleanup error."
            }`;
        }
      }
      setErrorMessage(
        `${error instanceof Error ? error.message : "Your post could not be completed."} Uploaded originals remain in your private Supabase bucket; you can retry publishing the saved draft.${cleanupWarning}`,
      );
      await reload();
    } finally {
      setBusy("");
    }
  }

  async function publishDraft(post: Post) {
    if (!supabase) return;
    setBusy(post.id);
    setErrorMessage("");
    try {
      await publishSavedPost(ownerId, post);
      setNotice("Your saved post is live on the public Fashion Connect storefront.");
      await reload();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not publish the saved post.",
      );
    } finally {
      setBusy("");
    }
  }

  async function makePrivate(post: Post) {
    if (!supabase) return;
    setBusy(post.id);
    setErrorMessage("");
    try {
      await invokeFunction("moments-make-private", { postId: post.id });
      setNotice(
        "The post is private again. Previously downloaded public copies cannot be recalled.",
      );
      await reload();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not make this post private.",
      );
    } finally {
      setBusy("");
    }
  }

  async function deleteDraft(post: Post) {
    if (!supabase) return;
    if (
      !window.confirm(
        "Delete this saved post and its files from Supabase Storage? This cannot be undone.",
      )
    ) {
      return;
    }
    setBusy(post.id);
    setErrorMessage("");
    try {
      const privatePaths = post.media
        .map((media) => media.storage_path)
        .filter((path): path is string => Boolean(path));
      const publicPaths = post.media
        .map((media) => media.public_storage_path)
        .filter((path): path is string => Boolean(path));
      if (privatePaths.length) {
        const { error: privateError } = await supabase.storage
          .from(privateBucket)
          .remove(privatePaths);
        if (privateError) throw privateError;
      }
      if (publicPaths.length) {
        const { error: publicError } = await supabase.storage
          .from(publicBucket)
          .remove(publicPaths);
        if (publicError) throw publicError;
      }
      const { error } = await supabase
        .from("owner_moment_posts")
        .delete()
        .eq("id", post.id)
        .eq("status", "draft");
      if (error) throw error;
      setNotice("The saved post was removed from your page.");
      await reload();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not delete the saved post.",
      );
    } finally {
      setBusy("");
    }
  }

  async function markContactHandled(message: ContactMessage) {
    if (!supabase) return;
    setBusy(message.message_id);
    setErrorMessage("");
    const { error } = await supabase
      .from("owner_moment_contact_messages")
      .update({ status: "handled" })
      .eq("id", message.message_id);
    if (error) {
      setErrorMessage(error.message);
    } else {
      setContactMessages((current) =>
        current.map((item) =>
          item.message_id === message.message_id ? { ...item, status: "handled" } : item,
        ),
      );
      setNotice("Message marked as handled.");
    }
    setBusy("");
  }

  if (!supabase) {
    return (
      <section className="moments-empty panel">
        <h2>Moments requires a connected shop account</h2>
        <p>Connect Supabase to manage your private drafts and public posts.</p>
      </section>
    );
  }

  return (
    <section className="moments-page" aria-label="Fashion Connect Moments">
      <header className="moments-dashboard-header">
        <div>
          <p className="moments-kicker">SHOP OWNER DASHBOARD</p>
          <h2>{pageView === "dashboard" ? `Welcome back, ${(profile?.display_name || ownerName).split(" ")[0]}` : pageView === "create" ? "Create a post" : pageView === "posts" ? "Your posts" : "Shopper messages"}</h2>
          <p>{pageView === "dashboard" ? "Here’s what’s happening with your shop moments." : pageView === "create" ? "Shape your post and preview how it will look to shoppers." : pageView === "posts" ? "Manage the posts saved and published on your page." : "Review and respond to messages from shoppers."}</p>
        </div>
        <div className="moments-heading-actions">
          {pageView !== "dashboard" && (
            <button className="secondary-button" type="button" onClick={() => setPageView("dashboard")}>
              <ArrowLeft size={15} /> Dashboard
            </button>
          )}
          {pageView === "dashboard" && (
            <>
              <button className="secondary-button" type="button" onClick={() => setPageView("posts")}>
                <Grid2X2 size={15} /> Manage posts
              </button>
              <button className="primary-button moments-dashboard-create" type="button" onClick={() => setPageView("create")}>
                <Plus size={16} /> Create post
              </button>
            </>
          )}
          {pageView !== "dashboard" && profile && (
            <a
              className="secondary-button moments-visit-link"
              href={publicPageUrl(profile.slug)}
              target="_blank"
              rel="noreferrer"
            >
              View public page <ArrowUpRight size={15} />
            </a>
          )}
        </div>
      </header>

      {notice && (
        <p className="moments-notice" role="status">
          <Check size={16} /> {notice}
        </p>
      )}
      {errorMessage && (
        <p className="moments-error" role="alert">
          <X size={16} /> {errorMessage}
        </p>
      )}

      <section className="moments-dashboard" hidden={pageView !== "dashboard"} aria-label="Moments overview">
        <div className="moments-dashboard-stats">
          <article className="moments-stat-card">
            <span className="moments-stat-icon published"><Globe size={18} /></span>
            <div><strong>{loading ? "—" : publishedPosts.length}</strong><span>Published posts</span></div>
            <small>Visible on your shop page</small>
          </article>
          <article className="moments-stat-card">
            <span className="moments-stat-icon drafts"><Bookmark size={18} /></span>
            <div><strong>{loading ? "—" : draftPosts.length}</strong><span>Saved drafts</span></div>
            <small>Private and ready for later</small>
          </article>
          <article className="moments-stat-card">
            <span className="moments-stat-icon messages"><MessageCircle size={18} /></span>
            <div><strong>{loading ? "—" : unreadMessages}</strong><span>New messages</span></div>
            <small>Waiting for your response</small>
          </article>
        </div>

        <div className="moments-dashboard-content">
          <section className="panel moments-dashboard-panel" aria-labelledby="moments-recent-posts-title">
            <div className="moments-dashboard-panel-heading">
              <div>
                <p className="moments-kicker">YOUR CONTENT</p>
                <h3 id="moments-recent-posts-title">Recent posts</h3>
              </div>
              <button className="secondary-button" type="button" onClick={() => setPageView("posts")}>
                Manage all <ArrowUpRight size={14} />
              </button>
            </div>
            {loading ? (
              <div className="moments-dashboard-empty"><LoaderCircle className="moments-spinner" size={18} /> Loading posts…</div>
            ) : recentPosts.length ? (
              <div className="moments-recent-posts">
                {recentPosts.map((post) => {
                  const media = post.media[0];
                  const previewUrl = post.status === "published" ? publicStorageUrl(media?.public_storage_path ?? null) : null;
                  return (
                    <article className="moments-recent-post" key={post.id}>
                      {previewUrl && media?.media_type === "image" ? (
                        <img src={previewUrl} alt="" loading="lazy" />
                      ) : (
                        <span className={`moments-recent-post-placeholder ${post.status}`}>
                          {media?.media_type === "video" ? <Film size={18} /> : post.status === "published" ? <Globe size={18} /> : <LockKeyhole size={18} />}
                        </span>
                      )}
                      <div className="moments-recent-post-copy">
                        <span className={`moments-post-visibility ${post.status === "published" ? "public" : "private"}`}>
                          {post.status === "published" ? <Globe size={12} /> : <LockKeyhole size={12} />}
                          {post.status === "published" ? "Published" : "Private draft"}
                        </span>
                        <strong>{post.caption || (media?.file_name ?? "Untitled post")}</strong>
                        <small>{friendlyDate(post.published_at ?? post.created_at)} · {post.media.length} {post.media.length === 1 ? "file" : "files"}</small>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="moments-dashboard-empty">
                <ImagePlus size={20} />
                <strong>Your first moment starts here</strong>
                <span>Share a photo or video to introduce your latest work.</span>
                <button className="primary-button" type="button" onClick={() => setPageView("create")}>
                  <Plus size={15} /> Create your first post
                </button>
              </div>
            )}
          </section>

          <section className="panel moments-dashboard-panel" aria-labelledby="moments-recent-messages-title">
            <div className="moments-dashboard-panel-heading">
              <div>
                <p className="moments-kicker">SHOPPER MESSAGES</p>
                <h3 id="moments-recent-messages-title">Recent messages</h3>
              </div>
              <button className="secondary-button" type="button" onClick={() => setPageView("messages")}>
                Open inbox <ArrowUpRight size={14} />
              </button>
            </div>
            {loading ? (
              <div className="moments-dashboard-empty"><LoaderCircle className="moments-spinner" size={18} /> Loading messages…</div>
            ) : recentMessages.length ? (
              <div className="moments-dashboard-messages">
                {recentMessages.map((message) => (
                  <article className={`moments-dashboard-message ${message.status}`} key={message.message_id}>
                    <span className="moments-message-avatar">{(message.shopper_name || "F").slice(0, 1).toUpperCase()}</span>
                    <div>
                      <div className="moments-dashboard-message-heading">
                        <strong>{message.shopper_name || "Fashion Connect shopper"}</strong>
                        <time>{friendlyDate(message.created_at)}</time>
                      </div>
                      <p>{message.body}</p>
                    </div>
                    {message.status === "new" && <span className="moments-unread-dot" aria-label="Unread" />}
                  </article>
                ))}
              </div>
            ) : (
              <div className="moments-dashboard-empty">
                <MessageCircle size={20} />
                <strong>No shopper messages yet</strong>
                <span>Messages sent through your public page will show up here.</span>
              </div>
            )}
          </section>
        </div>
      </section>

      <div className={`moments-layout moments-view-${pageView}`}>
        <div className="moments-composer-layout" hidden={pageView !== "create"}>
          <section className="panel moments-create-card" aria-labelledby="moments-create-title">
            <div className="moments-section-heading">
              <div className="moments-section-icon"><ImagePlus size={19} /></div>
              <div>
                <h3 id="moments-create-title">Create a post</h3>
                <p>
                  Add media, write a caption, and choose your audience.
                  <a className="moments-preview-jump" href="#moments-post-preview">
                    <ArrowDown size={13} /> Preview
                  </a>
                </p>
              </div>
            </div>

            <form className="moments-create-form" onSubmit={createPost}>
              <label className="moments-caption-label">
                <span>Caption <small>Optional</small></span>
                <textarea
                  maxLength={2200}
                  rows={3}
                  value={caption}
                  onChange={(event) => setCaption(event.target.value)}
                  placeholder="Share the story behind this look…"
                />
                <small className="moments-caption-count">{caption.length}/2200</small>
              </label>

              <input
                ref={fileInputRef}
                className="moments-file-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
                multiple
                onChange={chooseFiles}
                disabled={Boolean(busy)}
              />
              <button
                className={`moments-dropzone${dragActive ? " is-drag-active" : ""}`}
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragEnter={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setDragActive(false);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragActive(false);
                  acceptFiles(Array.from(event.dataTransfer.files));
                }}
                disabled={Boolean(busy)}
              >
                <span className="moments-dropzone-icon"><Plus size={18} /></span>
                <span className="moments-dropzone-copy">
                  <strong>{files.length ? `${files.length} file${files.length === 1 ? "" : "s"} selected` : "Drop photos or a video"}</strong>
                  <small>Up to 10 photos or one video · 15 MB photos · 100 MB video</small>
                </span>
                <span className="moments-browse-button">{files.length ? "Change" : "Browse"}</span>
              </button>

              {files.length > 0 && (
                <div className="moments-selected-list" aria-label="Selected media">
                  {files.map((file, index) => (
                    <div className="moments-selected-item" key={`${file.name}-${index}`}>
                      {videoTypes.has(file.type) ? <Film size={14} /> : <ImagePlus size={14} />}
                      <span title={file.name}>{file.name}</span>
                      <small>{formatBytes(file.size)}</small>
                      <button
                        type="button"
                        aria-label={`Remove ${file.name}`}
                        onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <fieldset className="moments-visibility">
                <legend>Choose your audience</legend>
                <label className={visibility === "public" ? "selected" : ""}>
                  <input
                    type="radio"
                    name="moments-visibility"
                    value="public"
                    checked={visibility === "public"}
                    onChange={() => setVisibility("public")}
                  />
                  <Globe size={17} />
                  <span><strong>Public</strong><small>Visible to visitors on your shop page</small></span>
                  {visibility === "public" && <Check size={15} className="moments-audience-check" />}
                </label>
                <label className={visibility === "private" ? "selected" : ""}>
                  <input
                    type="radio"
                    name="moments-visibility"
                    value="private"
                    checked={visibility === "private"}
                    onChange={() => setVisibility("private")}
                  />
                  <LockKeyhole size={17} />
                  <span><strong>Private</strong><small>Only you can see it; save for later</small></span>
                  {visibility === "private" && <Check size={15} className="moments-audience-check" />}
                </label>
              </fieldset>

              <button
                className="primary-button moments-submit"
                type="submit"
                disabled={Boolean(busy) || !profile}
              >
                {busy === "post" ? (
                  <><LoaderCircle className="moments-spinner" size={16} /> Saving post…</>
                ) : (
                  <><Plus size={16} /> {visibility === "public" ? "Publish post" : "Save private post"}</>
                )}
              </button>
              {!profile && (
                <div className="moments-inline-hint">
                  Set up your public page before creating a post.{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setPageView("dashboard");
                      setProfileOpen(true);
                    }}
                  >
                    Set up page
                  </button>
                </div>
              )}
            </form>
          </section>

          <aside className="moments-live-preview" aria-label="Public post preview">
            <div className="moments-live-preview-heading">
              <div>
                <p className="moments-kicker">SHOP FEED</p>
                <h3 id="moments-post-preview">Post preview</h3>
              </div>
              <span className={`moments-preview-audience ${visibility}`}>
                {visibility === "public" ? <Globe size={12} /> : <LockKeyhole size={12} />}
                {visibility === "public" ? "Public" : "Private"}
              </span>
            </div>
            <div className="moments-reel-preview">
              <div className="moments-reel-preview-media">
                {filePreviews[0] && (
                  videoTypes.has(filePreviews[0].file.type) ? (
                    <video src={filePreviews[0].url} autoPlay muted loop playsInline />
                  ) : (
                    <img src={filePreviews[0].url} alt="Preview of the selected post media" />
                  )
                )}
                {!filePreviews.length && (
                  <div className="moments-preview-placeholder">
                    <ImagePlus size={28} />
                    <span>Your photo or video will appear here</span>
                  </div>
                )}
              </div>
              <div className="moments-reel-preview-scrim" />
              {files.length > 1 && (
                <span className="moments-preview-media-count">1 of {files.length}</span>
              )}
              <div className="moments-reel-preview-content">
                <div className="moments-preview-shop">
                  <span>{(profile?.display_name || ownerName).slice(0, 1).toUpperCase()}</span>
                  <div>
                    <strong>{profile?.display_name || ownerName}</strong>
                    <small>@{profile?.slug || slug}</small>
                  </div>
                  <ArrowUpRight size={14} />
                </div>
                <p>{caption || "Your caption will appear here."}</p>
                <div className="moments-preview-meta">
                  <span><Store size={12} /> Independent shop</span>
                  <span>Just now</span>
                </div>
              </div>
              <div className="moments-preview-actions" aria-hidden="true">
                <span><Heart size={18} /><small>Like</small></span>
                <span><MessageCircle size={18} /><small>Comment</small></span>
                <span><Bookmark size={17} /><small>Save</small></span>
                <span><Send size={17} /><small>Contact</small></span>
                <span><Share2 size={17} /><small>Share</small></span>
              </div>
            </div>
            <p className="moments-preview-note">
              {visibility === "public"
                ? "This is how the post will appear in your shop feed."
                : "Only you can see this draft until you publish it."}
              {files.length > 1 && " The feed displays the first selected file."}
            </p>
          </aside>
        </div>

          <section className="panel moments-library" aria-labelledby="moments-library-title" hidden={pageView !== "posts"}>
            <div className="moments-library-heading">
              <div>
                <p className="moments-kicker"><Grid2X2 size={12} /> YOUR CONTENT</p>
                <h3 id="moments-library-title">Post library</h3>
                <p>Keep drafts private or manage what shoppers can see.</p>
              </div>
              <div className="moments-library-tabs" role="tablist" aria-label="Post library">
                <button
                  type="button"
                  role="tab"
                  id="moments-tab-published"
                  aria-selected={activeLibrary === "published"}
                  aria-controls="moments-panel-published"
                  onClick={() => setActiveLibrary("published")}
                >
                  <Globe size={14} /> Published <span>{publishedPosts.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  id="moments-tab-drafts"
                  aria-selected={activeLibrary === "drafts"}
                  aria-controls="moments-panel-drafts"
                  onClick={() => setActiveLibrary("drafts")}
                >
                  <Bookmark size={14} /> Saved <span>{draftPosts.length}</span>
                </button>
              </div>
            </div>
            {loading ? (
              <div className="moments-loading" role="status">
                <LoaderCircle className="moments-spinner" size={19} /> Loading your posts…
              </div>
            ) : activeLibrary === "drafts" ? (
              <div id="moments-panel-drafts" role="tabpanel" aria-labelledby="moments-tab-drafts">
                {draftPosts.length ? (
                  <div className="moments-post-grid">
                    {draftPosts.map((post) => (
                      <article className="moments-post-card" key={post.id}>
                        <div className="moments-post-card-heading">
                          <span className="moments-post-visibility private">
                            <LockKeyhole size={13} /> Private draft
                          </span>
                          <time>{friendlyDate(post.created_at)}</time>
                        </div>
                        {post.caption && <p className="moments-post-caption">{post.caption}</p>}
                        <div className="moments-post-media-list">
                          {post.media.map((media) => (
                            <div className="moments-post-media" key={media.id}>
                              {media.media_type === "video" ? <Film size={16} /> : <ImagePlus size={16} />}
                              <span>{media.file_name}</span>
                              <small>{formatBytes(Number(media.file_size_bytes))}</small>
                            </div>
                          ))}
                          {!post.media.length && <small>No media uploaded yet.</small>}
                          {post.media.some((media) => !media.storage_path) && (
                            <small>
                              This draft uses the previous storage setup. Delete it and upload the files again.
                            </small>
                          )}
                        </div>
                        <div className="moments-post-actions">
                          <button
                            className="primary-button"
                            type="button"
                            disabled={
                              Boolean(busy) ||
                              !post.media.length ||
                              post.media.some((media) => !media.storage_path)
                            }
                            onClick={() => void publishDraft(post)}
                          >
                            {busy === post.id ? <LoaderCircle className="moments-spinner" size={15} /> : <Globe size={15} />}
                            Publish
                          </button>
                          <button
                            className="icon-button moments-delete-button"
                            type="button"
                            aria-label="Delete saved post"
                            disabled={Boolean(busy)}
                            onClick={() => void deleteDraft(post)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="moments-empty">
                    <LockKeyhole size={20} />
                    <strong>No private posts yet</strong>
                    <p>Save a post as Private and it will stay here for a future repost.</p>
                  </div>
                )}
              </div>
            ) : (
              <div id="moments-panel-published" role="tabpanel" aria-labelledby="moments-tab-published">
                {publishedPosts.length ? (
                  <div className="moments-post-grid">
                    {publishedPosts.map((post) => (
                      <article className="moments-post-card" key={post.id}>
                        <div className="moments-post-card-heading">
                          <span className="moments-post-visibility public">
                            <Globe size={13} /> Public
                          </span>
                          <time>{friendlyDate(post.published_at ?? post.created_at)}</time>
                        </div>
                        {post.caption && <p className="moments-post-caption">{post.caption}</p>}
                        <div className="moments-public-preview">
                          {post.media.slice(0, 3).map((media) => {
                            const url = publicStorageUrl(media.public_storage_path);
                            if (!url) return null;
                            return media.media_type === "video" ? (
                              <video key={media.id} src={url} controls playsInline preload="none" />
                            ) : (
                              <img key={media.id} src={url} alt="" loading="lazy" />
                            );
                          })}
                        </div>
                        <div className="moments-post-actions">
                          <a className="secondary-button" href={publicPageUrl(profile?.slug ?? "")} target="_blank" rel="noreferrer">
                            <ArrowUpRight size={15} /> View page
                          </a>
                          <button
                            className="secondary-button"
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() => void makePrivate(post)}
                          >
                            {busy === post.id ? <LoaderCircle className="moments-spinner" size={15} /> : <LockKeyhole size={15} />}
                            Make private
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="moments-empty">
                    <Globe size={20} />
                    <strong>Your page is ready when you are</strong>
                    <p>Choose Public when creating a post to share it on your page.</p>
                  </div>
                )}
              </div>
            )}
          </section>

        <aside
          className={`moments-side-column moments-view-${pageView}`}
          hidden={pageView !== "dashboard" && pageView !== "messages"}
        >
          <section className="panel moments-page-profile" hidden={pageView !== "dashboard"}>
            <div className="moments-profile-heading">
              <div>
                <p className="moments-kicker">PUBLIC PAGE</p>
                <h3>{profile?.display_name ?? "Set up your page"}</h3>
              </div>
              <button className="secondary-button moments-edit-profile" type="button" onClick={() => setProfileOpen((open) => !open)}>
                {profileOpen ? "Close" : profile ? "Edit" : "Set up"}
              </button>
            </div>
            {profile?.bio ? <p className="moments-side-copy">{profile.bio}</p> : (
              <p className="moments-side-copy">Choose a page name and link so customers can visit your public posts.</p>
            )}
            {profile && (
              <p className="moments-profile-url">
                <span>Public page link</span>
                {publicPageUrl(profile.slug).replace(/^https?:\/\//, "")}
              </p>
            )}
            {profile && (
              <div className="moments-page-link-actions">
                <button className="secondary-button" type="button" onClick={() => void copyPublicPageLink()}>
                  {linkCopied ? <Check size={15} /> : <Copy size={15} />}
                  {linkCopied ? "Copied" : "Copy link"}
                </button>
                <a className="secondary-button moments-visit-link" href={publicPageUrl(profile.slug)} target="_blank" rel="noreferrer">
                  <ArrowUpRight size={15} /> Visit page
                </a>
              </div>
            )}
            {profileOpen && (
              <form className="moments-profile-form" onSubmit={(event) => void saveProfile(event)}>
                <label>
                  Page name
                  <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={80} required />
                </label>
                <label>
                  Page link
                  <span className="moments-slug-input">
                    <span>{import.meta.env.VITE_STOREFRONT_URL ? "/shop/" : "/moments/"}</span>
                    <input value={slug} onChange={(event) => setSlug(event.target.value)} maxLength={40} pattern="[a-zA-Z0-9-]+" required />
                  </span>
                </label>
                <label>
                  About your shop
                  <textarea value={bio} onChange={(event) => setBio(event.target.value)} maxLength={500} rows={3} />
                </label>
                <label>
                  Shop location (city or area)
                  <input
                    value={publicLocation}
                    onChange={(event) => setPublicLocation(event.target.value)}
                    maxLength={120}
                    placeholder="e.g. Kumasi, Ashanti Region"
                    disabled={!locationFieldAvailable}
                    aria-describedby="moments-location-note"
                  />
                </label>
                <p className="moments-location-note" id="moments-location-note">
                  {locationFieldAvailable
                    ? "This location appears on your public page. Share only a location you want visitors to see."
                    : "Location is unavailable until the latest Moments database migration is applied."}
                </p>
                <label>
                  Public phone number
                  <input value={publicPhone} onChange={(event) => setPublicPhone(event.target.value)} maxLength={32} type="tel" placeholder="Leave blank to keep private" />
                </label>
                <label>
                  Public WhatsApp number
                  <input value={publicWhatsApp} onChange={(event) => setPublicWhatsApp(event.target.value)} maxLength={32} type="tel" placeholder="Include country code" />
                </label>
                <label>
                  Public email
                  <input value={publicEmail} onChange={(event) => setPublicEmail(event.target.value)} maxLength={254} type="email" placeholder="Leave blank to keep private" />
                </label>
                <label className="moments-contact-toggle">
                  <input
                    type="checkbox"
                    checked={contactFormEnabled}
                    onChange={(event) => setContactFormEnabled(event.target.checked)}
                  />
                  Accept messages through Fashion Connect
                </label>
                <button className="primary-button" type="submit" disabled={busy === "profile"}>
                  {busy === "profile" ? <LoaderCircle className="moments-spinner" size={15} /> : <Check size={15} />}
                  Save page
                </button>
              </form>
            )}
          </section>

          <section className="panel moments-contact-inbox" hidden={pageView !== "messages"}>
            <div className="moments-inbox-heading">
              <div>
                <p className="moments-kicker">SHOPPER MESSAGES</p>
                <h3>Contact inbox</h3>
              </div>
              <span>{contactMessages.filter((message) => message.status === "new").length}</span>
            </div>
            {contactMessages.length ? (
              <div className="moments-inbox-list">
                {contactMessages.map((message) => (
                  <article className={`moments-inbox-message ${message.status}`} key={message.message_id}>
                    <div className="moments-inbox-message-heading">
                      <strong>{message.shopper_name || "Fashion Connect shopper"}</strong>
                      <time>{friendlyDate(message.created_at)}</time>
                    </div>
                    <a href={`mailto:${message.shopper_email}`}>{message.shopper_email}</a>
                    <p>{message.body}</p>
                    {message.status === "new" ? (
                      <button
                        type="button"
                        disabled={busy === message.message_id}
                        onClick={() => void markContactHandled(message)}
                      >
                        {busy === message.message_id ? <LoaderCircle className="moments-spinner" size={14} /> : <Check size={14} />}
                        Mark handled
                      </button>
                    ) : (
                      <small className="moments-message-handled">Handled</small>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <p className="moments-side-copy">Shopper messages sent through your public page will appear here.</p>
            )}
          </section>

          <p className="moments-privacy-note" hidden={pageView !== "dashboard"}>
            Private drafts are accessible only to your signed-in shop account. Contact details are shown only when you add them above.
          </p>
        </aside>
      </div>
    </section>
  );
}

type PublicMomentRow = {
  display_name: string;
  bio: string;
  post_id: string;
  caption: string;
  published_at: string;
  media_type: "image" | "video";
  public_storage_path: string;
  display_order: number;
};

export function PublicMomentsPage({ slug }: { slug: string }) {
  const [rows, setRows] = useState<PublicMomentRow[]>([]);
  const [profile, setProfile] = useState<{ display_name: string; bio: string; public_location: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const displayName = profile?.display_name ?? "";
  const bio = profile?.bio ?? "";
  const posts = useMemo(() => {
    const grouped = new Map<string, { caption: string; published_at: string; media: PublicMomentRow[] }>();
    for (const row of rows) {
      const post = grouped.get(row.post_id) ?? {
        caption: row.caption,
        published_at: row.published_at,
        media: [],
      };
      post.media.push(row);
      grouped.set(row.post_id, post);
    }
    return [...grouped.entries()];
  }, [rows]);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!supabase) {
        setErrorMessage("This public page is not available right now.");
        setLoading(false);
        return;
      }
      const [profileResult, postsResult] = await Promise.all([
        supabase.rpc("get_public_owner_moment_profile", { p_slug: slug }),
        supabase.rpc("get_public_owner_moments", { p_slug: slug }),
      ]);
      if (!active) return;
      if (profileResult.error || postsResult.error) {
        setErrorMessage(
          "This public page could not be loaded. Please try again later.",
        );
      } else {
        const profileRows = (profileResult.data ?? []) as Array<{
          display_name: string;
          bio: string;
          public_location?: string;
        }>;
        setProfile(profileRows[0] ? { ...profileRows[0], public_location: profileRows[0].public_location ?? "" } : null);
        setRows((postsResult.data ?? []) as PublicMomentRow[]);
      }
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [slug]);

  return (
    <main className="public-moments-shell">
      <header className="public-moments-header">
        <a className="public-moments-brand" href="/">
          Fashion <strong>Connect</strong>
        </a>
        <span>SHOP MOMENTS</span>
      </header>
      <section className="public-moments-profile">
        <span className="public-moments-avatar">{displayName.slice(0, 1).toUpperCase() || "F"}</span>
        <p className="moments-kicker">FASHION CONNECT MOMENTS</p>
        <h1>{displayName || (loading ? "Loading page…" : "Page not found")}</h1>
        {bio && <p>{bio}</p>}
        {profile?.public_location && (
          <p className="public-moments-location"><MapPin size={15} /> {profile.public_location}</p>
        )}
      </section>
      {loading ? (
        <div className="public-moments-status" role="status">
          <LoaderCircle className="moments-spinner" size={20} /> Loading public posts…
        </div>
      ) : errorMessage ? (
        <div className="public-moments-status" role="alert">{errorMessage}</div>
      ) : posts.length ? (
        <section className="public-moments-grid" aria-label="Published posts">
          {posts.map(([postId, post]) => (
            <article className="public-moment-card" key={postId}>
              <div className="public-moment-media">
                {post.media.map((media) => {
                  const url = publicStorageUrl(media.public_storage_path);
                  if (!url) return null;
                  return media.media_type === "video" ? (
                    <video key={`${postId}-${media.display_order}`} src={url} controls playsInline preload="none" />
                  ) : (
                    <img key={`${postId}-${media.display_order}`} src={url} alt="" loading="lazy" />
                  );
                })}
              </div>
              {post.caption && <p>{post.caption}</p>}
              <time>{friendlyDate(post.published_at)}</time>
            </article>
          ))}
        </section>
      ) : !loading && !profile ? (
        <div className="public-moments-status">This page does not exist or is not public.</div>
      ) : (
        <div className="public-moments-status">No public posts yet.</div>
      )}
      <footer className="public-moments-footer">Fashion Connect · Discover Fashion. Share Creativity.</footer>
    </main>
  );
}
