import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { Session } from "@supabase/supabase-js";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Check,
  Clapperboard,
  Heart,
  LoaderCircle,
  LogIn,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Phone,
  RefreshCw,
  Search,
  Send,
  Share2,
  Store,
  UserRound,
  UsersRound,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { supabase } from "./lib/supabase";

type FeedRow = {
  owner_id: string;
  owner_slug: string;
  owner_name: string;
  owner_bio: string;
  public_phone: string;
  public_whatsapp: string;
  public_email: string;
  contact_form_enabled: boolean;
  post_id: string;
  caption: string;
  published_at: string;
  media_type: "image" | "video";
  public_storage_path: string;
  display_order: number;
  like_count: number;
  comment_count: number;
  viewer_liked: boolean;
  viewer_following: boolean;
  viewer_favorited: boolean;
};

type MomentPost = Omit<FeedRow, "media_type" | "public_storage_path" | "display_order"> & {
  media: Array<{
    media_type: "image" | "video";
    public_storage_path: string;
    display_order: number;
  }>;
};

type ShopProfile = {
  owner_id: string;
  slug: string;
  display_name: string;
  bio: string;
  public_phone: string;
  public_whatsapp: string;
  public_email: string;
  contact_form_enabled: boolean;
};

type MomentComment = {
  comment_id: string;
  shopper_name: string;
  body: string;
  created_at: string;
};

type AuthMode = "signin" | "signup";
type FeedTab = "discover" | "following" | "saved";

function groupRows(rows: FeedRow[]): MomentPost[] {
  const grouped = new Map<string, MomentPost>();
  for (const row of rows) {
    const post = grouped.get(row.post_id) ?? {
      ...row,
      media: [],
    };
    post.media.push({
      media_type: row.media_type,
      public_storage_path: row.public_storage_path,
      display_order: row.display_order,
    });
    grouped.set(row.post_id, post);
  }
  return [...grouped.values()];
}

function mediaUrl(path: string) {
  return supabase?.storage.from("owner-moments-public").getPublicUrl(path).data.publicUrl ?? "";
}

function formatCount(value: number) {
  return new Intl.NumberFormat(undefined, {
    notation: value > 999 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(value);
}

function cleanPhone(value: string) {
  return value.replace(/[^\d+]/g, "");
}

function cleanWhatsApp(value: string) {
  return value.replace(/\D/g, "");
}

function canUseStorefront(role: string) {
  return role === "owner" || role === "shopper";
}

function getShopSlug() {
  const [section, slug] = window.location.pathname.split("/").filter(Boolean);
  if ((section !== "shop" && section !== "moments") || !slug) return null;
  try {
    return decodeURIComponent(slug);
  } catch {
    return null;
  }
}

export function StorefrontApp() {
  const shopSlug = getShopSlug();
  const [session, setSession] = useState<Session | null>(null);
  const [accountRole, setAccountRole] = useState("");
  const [posts, setPosts] = useState<MomentPost[]>([]);
  const [shopProfile, setShopProfile] = useState<ShopProfile | null>(null);
  const [tab, setTab] = useState<FeedTab>("discover");
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>("signin");
  const [commentsPost, setCommentsPost] = useState<MomentPost | null>(null);
  const [contactShop, setContactShop] = useState<ShopProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [pageOffset, setPageOffset] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        setErrorMessage(error.message);
        return;
      }
      if (active) setSession(data.session);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) setSession(nextSession);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadRole() {
      if (!supabase || !session?.user) {
        setAccountRole("");
        return;
      }
      const { data, error } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", session.user.id)
        .maybeSingle();
      if (!active) return;
      if (error) {
        setErrorMessage(error.message);
        return;
      }
      setAccountRole(data?.role ?? "");
    }
    void loadRole();
    return () => {
      active = false;
    };
  }, [session?.user]);

  const fetchFeed = useCallback(
    async (offset: number, append: boolean) => {
      if (!supabase) {
        setErrorMessage("The Fashion Connect storefront is not connected to Supabase yet.");
        setLoading(false);
        return;
      }
      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setErrorMessage("");
      }
      const { data, error } = await supabase.rpc("get_public_moment_feed", {
        p_slug: shopSlug,
        p_limit: 40,
        p_offset: offset,
      });
      if (error) {
        setErrorMessage(`Could not load the fashion feed: ${error.message}`);
        setLoading(false);
        setLoadingMore(false);
        return;
      }
      const rows = (data ?? []) as FeedRow[];
      const pagePosts = groupRows(rows);
      setPosts((current) => {
        if (!append) return pagePosts;
        const existingIds = new Set(current.map((post) => post.post_id));
        return [...current, ...pagePosts.filter((post) => !existingIds.has(post.post_id))];
      });
      setHasMore(pagePosts.length >= 40);
      setPageOffset(offset);
      setLoading(false);
      setLoadingMore(false);
    },
    [shopSlug],
  );

  const refreshLatest = useCallback(async () => {
    if (!supabase) return;
    const loadedLimit = Math.min(Math.max(pageOffset + 40, 40), 100);
    const { data, error } = await supabase.rpc("get_public_moment_feed", {
      p_slug: shopSlug,
      p_limit: loadedLimit,
      p_offset: 0,
    });
    if (error) {
      setErrorMessage(`Could not refresh the fashion feed: ${error.message}`);
      return;
    }
    const latestPosts = groupRows((data ?? []) as FeedRow[]);
    setPosts((current) => {
      const refreshedIds = new Set(latestPosts.map((post) => post.post_id));
      return [
        ...latestPosts,
        ...current.slice(loadedLimit).filter((post) => !refreshedIds.has(post.post_id)),
      ];
    });
    setHasMore(latestPosts.length >= loadedLimit);
    setPageOffset(Math.min(pageOffset, loadedLimit - 40));
    setErrorMessage("");
  }, [pageOffset, shopSlug]);

  useEffect(() => {
    const timerId = window.setTimeout(() => void fetchFeed(0, false), 0);
    return () => window.clearTimeout(timerId);
  }, [fetchFeed]);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const channel = client
      .channel("public-moment-feed", { config: { private: false } })
      .on("broadcast", { event: "moment_changed" }, () => {
        void refreshLatest();
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setErrorMessage("Live updates are unavailable. Use Refresh to check for new posts.");
        }
      });
    return () => {
        void client.removeChannel(channel);
    };
  }, [refreshLatest]);

  useEffect(() => {
    if (!shopSlug || !supabase) {
      return;
    }
    let active = true;
    async function loadProfile() {
      const { data, error } = await supabase!.rpc("get_public_owner_moment_profile", {
        p_slug: shopSlug,
      });
      if (!active) return;
      if (error) {
        setErrorMessage(`Could not load this shop page: ${error.message}`);
        return;
      }
      const profile = ((data ?? []) as ShopProfile[])[0] ?? null;
      setShopProfile(profile);
    }
    void loadProfile();
    return () => {
      active = false;
    };
  }, [shopSlug]);

  const visiblePosts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return posts.filter((post) => {
      if (tab === "following" && !post.viewer_following) return false;
      if (tab === "saved" && !post.viewer_favorited) return false;
      if (!query) return true;
      const searchable = `${post.owner_name} ${post.owner_slug} ${post.caption}`.toLocaleLowerCase();
      return searchable.includes(query);
    });
  }, [posts, search, tab]);

  const showError = useCallback((message: string) => {
    setNotice("");
    setErrorMessage(message);
  }, []);

  function requireStorefrontAccount() {
    if (!session?.user) {
      setAuthMode("signin");
      setAuthOpen(true);
      setNotice("Sign in with your Fashion Connect account to interact with shops.");
      return false;
    }
    if (!accountRole) {
      showError("Your account is still loading. Please try again in a moment.");
      return false;
    }
    if (!canUseStorefront(accountRole)) {
      showError("Your Fashion Connect account is not active. Please contact support.");
      return false;
    }
    return true;
  }

  async function togglePostFlag(
    post: MomentPost,
    flag: "like" | "favorite",
  ): Promise<boolean> {
    if (!supabase || !requireStorefrontAccount() || !session?.user) return false;
    const isActive = flag === "like" ? post.viewer_liked : post.viewer_favorited;
    const table =
      flag === "like" ? "owner_moment_post_likes" : "owner_moment_post_favorites";
    const request = isActive
      ? supabase
          .from(table)
          .delete()
          .eq("post_id", post.post_id)
          .eq("shopper_id", session.user.id)
      : supabase.from(table).insert({
          owner_id: post.owner_id,
          post_id: post.post_id,
          shopper_id: session.user.id,
        });
    const { error } = await request;
    if (error) {
      showError(`Could not update this post: ${error.message}`);
      return false;
    }
    setPosts((current) =>
      current.map((item) =>
        item.post_id !== post.post_id
          ? item
          : {
              ...item,
              viewer_liked: flag === "like" ? !isActive : item.viewer_liked,
              viewer_favorited: flag === "favorite" ? !isActive : item.viewer_favorited,
              like_count:
                flag === "like" ? item.like_count + (isActive ? -1 : 1) : item.like_count,
            },
      ),
    );
    return true;
  }

  async function toggleFollow(post: MomentPost) {
    if (!supabase || !requireStorefrontAccount() || !session?.user) return;
    if (post.owner_id === session.user.id) {
      showError("You cannot follow your own shop.");
      return;
    }
    const isFollowing = post.viewer_following;
    const request = isFollowing
      ? supabase
          .from("owner_moment_shop_follows")
          .delete()
          .eq("owner_id", post.owner_id)
          .eq("shopper_id", session.user.id)
      : supabase.from("owner_moment_shop_follows").insert({
          owner_id: post.owner_id,
          shopper_id: session.user.id,
        });
    const { error } = await request;
    if (error) {
      showError(`Could not update your shop follow: ${error.message}`);
      return;
    }
    setPosts((current) =>
      current.map((item) =>
        item.owner_id === post.owner_id
          ? { ...item, viewer_following: !isFollowing }
          : item,
      ),
    );
  }

  async function sharePost(post: MomentPost) {
    const url = `${window.location.origin}/moments/${encodeURIComponent(post.owner_slug)}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${post.owner_name} on Fashion Connect`,
          text: post.caption || "Discover this look on Fashion Connect.",
          url,
        });
      } else {
        await navigator.clipboard.writeText(url);
        setNotice("Shop link copied.");
      }
    } catch (error) {
      if (error instanceof Error && error.name !== "AbortError") {
        showError(`Could not share this shop: ${error.message}`);
      }
    }
  }

  function openContact(profile: ShopProfile) {
    if (!profile.contact_form_enabled) {
      showError("This shop is not accepting contact form messages. Use one of its listed contact options.");
      return;
    }
    if (!session?.user) {
      setAuthMode("signin");
      setAuthOpen(true);
      setNotice("Sign in to send a message to this shop.");
      return;
    }
    if (!accountRole) {
      showError("Your account is still loading. Please try again in a moment.");
      return;
    }
    if (!canUseStorefront(accountRole)) {
      showError("Your Fashion Connect account is not active. Please contact support.");
      return;
    }
    if (profile.owner_id === session.user.id) {
      showError("You are viewing your own shop page.");
      return;
    }
    setContactShop(profile);
  }

  async function signOut() {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) showError(`Could not sign out: ${error.message}`);
    else setNotice("You have signed out.");
  }

  return (
    <div className="storefront-shell">
      <header className="storefront-header">
        <a className="brand-lockup" href="/moments" aria-label="Fashion Connect home">
          <span className="brand-mark"><Clapperboard size={19} /></span>
          <span>fashion<span className="brand-light">connect</span></span>
        </a>
        <div className="storefront-header-actions">
          <button
            className={`search-toggle ${searchOpen ? "active" : ""}`}
            type="button"
            aria-label="Search shops and looks"
            onClick={() => setSearchOpen((open) => !open)}
          >
            <Search size={19} />
          </button>
          {session?.user ? (
            <button className="account-button" type="button" onClick={() => void signOut()}>
              <UserRound size={17} />
              <span>{session.user.email?.split("@")[0] ?? "Account"}</span>
              <small>Sign out</small>
            </button>
          ) : (
            <button
              className="signin-button"
              type="button"
              onClick={() => {
                setAuthMode("signin");
                setAuthOpen(true);
              }}
            >
              <LogIn size={16} /> Sign in
            </button>
          )}
        </div>
      </header>

      {searchOpen && (
        <div className="search-bar">
          <Search size={18} />
          <input
            autoFocus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search shops, looks, or #hashtags"
            aria-label="Search shops, looks, or hashtags"
          />
          {search && (
            <button type="button" aria-label="Clear search" onClick={() => setSearch("")}>
              <X size={17} />
            </button>
          )}
        </div>
      )}

      {shopSlug ? (
        <main className="shop-page">
          <a className="back-link" href="/moments"><ArrowLeft size={16} /> Discover</a>
          {shopProfile ? (
            <section className="shop-profile-card">
              <div className="shop-avatar">{shopProfile.display_name.slice(0, 1).toUpperCase()}</div>
              <div className="shop-profile-copy">
                <p className="eyebrow">FASHION CONNECT SHOP</p>
                <h1>{shopProfile.display_name}</h1>
                <p>{shopProfile.bio || "Independent fashion, shared with the community."}</p>
                <div className="shop-contact-links">
                  {shopProfile.public_phone && (
                    <a href={`tel:${cleanPhone(shopProfile.public_phone)}`}><Phone size={15} /> Call</a>
                  )}
                  {shopProfile.public_whatsapp && (
                    <a
                      href={`https://wa.me/${cleanWhatsApp(shopProfile.public_whatsapp)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <MessageCircle size={15} /> WhatsApp
                    </a>
                  )}
                  {shopProfile.public_email && (
                    <a href={`mailto:${shopProfile.public_email}`}><Mail size={15} /> Email</a>
                  )}
                  {shopProfile.contact_form_enabled && (
                    <button type="button" onClick={() => openContact(shopProfile)}>
                      <Send size={15} /> Message shop
                    </button>
                  )}
                  {session?.user && canUseStorefront(accountRole) && posts[0]?.owner_id !== session.user.id && (
                    <button
                      type="button"
                      className="shop-follow-button"
                      onClick={() => {
                        const firstPost = posts[0];
                        if (firstPost) void toggleFollow(firstPost);
                        else showError("Follow this shop from one of its public posts.");
                      }}
                    >
                      <UsersRound size={15} />
                      {posts[0]?.viewer_following ? "Following" : "Follow shop"}
                    </button>
                  )}
                </div>
              </div>
            </section>
          ) : loading ? (
            <div className="shop-profile-loading"><LoaderCircle className="spin" size={20} /> Finding this shop…</div>
          ) : (
            <div className="shop-profile-loading">This shop page is not available.</div>
          )}
          <section className="shop-feed-heading">
            <div>
              <p className="eyebrow">LATEST FROM THE SHOP</p>
              <h2>Shop moments</h2>
            </div>
            <button className="feed-refresh-button" type="button" onClick={() => void fetchFeed(0, false)}>
              <RefreshCw size={14} /> Refresh
            </button>
          </section>
          <FeedContent
            posts={visiblePosts}
            loading={loading}
            loadingMore={loadingMore}
            hasMore={hasMore}
            onLoadMore={() => void fetchFeed(pageOffset + 40, true)}
            onLike={(post) => togglePostFlag(post, "like")}
            onFavorite={(post) => void togglePostFlag(post, "favorite")}
            onFollow={(post) => void toggleFollow(post)}
            onComments={setCommentsPost}
            onShare={(post) => void sharePost(post)}
            onContact={() => shopProfile && openContact(shopProfile)}
            onSearchTag={(value) => {
              setSearch(value);
              setSearchOpen(true);
            }}
          />
        </main>
      ) : (
        <main className="discover-layout">
          <aside className="discover-sidebar">
            <div className="sidebar-intro">
              <span className="sidebar-star">✳</span>
              <p>Style has a home.</p>
              <span>Meet the makers behind the looks.</span>
            </div>
            <nav aria-label="Discover feed">
              <button className={tab === "discover" ? "selected" : ""} type="button" onClick={() => setTab("discover")}>
                <Clapperboard size={18} /> For you
              </button>
              <button className={tab === "following" ? "selected" : ""} type="button" onClick={() => setTab("following")}>
                <UsersRound size={18} /> Following
              </button>
              <button className={tab === "saved" ? "selected" : ""} type="button" onClick={() => setTab("saved")}>
                <Bookmark size={18} /> Saved looks
              </button>
            </nav>
            <div className="sidebar-signup">
              <Store size={20} />
              <strong>Fashion is better shared.</strong>
              <p>Join shoppers who discover and support independent fashion shops.</p>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("signup");
                  setAuthOpen(true);
                }}
              >
                Create shopper account
              </button>
            </div>
            <p className="sidebar-footnote">Discover · Connect · Wear your story</p>
          </aside>

          <section className="discover-content">
            <div className="discover-heading">
              <div>
                <p className="eyebrow">THE FASHION FEED</p>
                <h1>{tab === "following" ? "Shops you follow" : tab === "saved" ? "Saved for your style board" : "Find your next look"}</h1>
              </div>
              <div className="discover-heading-tools">
                <span className="feed-mark"><Clapperboard size={16} /> MOMENTS</span>
                <button className="feed-refresh-button" type="button" onClick={() => void fetchFeed(0, false)}>
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>
            </div>
            <FeedContent
              posts={visiblePosts}
              loading={loading}
              loadingMore={loadingMore}
              hasMore={hasMore}
              onLoadMore={() => void fetchFeed(pageOffset + 40, true)}
              onLike={(post) => togglePostFlag(post, "like")}
              onFavorite={(post) => void togglePostFlag(post, "favorite")}
              onFollow={(post) => void toggleFollow(post)}
              onComments={setCommentsPost}
              onShare={(post) => void sharePost(post)}
              onContact={(post) => {
                openContact({
                  owner_id: post.owner_id,
                  slug: post.owner_slug,
                  display_name: post.owner_name,
                  bio: post.owner_bio,
                  public_phone: post.public_phone,
                  public_whatsapp: post.public_whatsapp,
                  public_email: post.public_email,
                  contact_form_enabled: post.contact_form_enabled,
                });
              }}
              onSearchTag={(value) => {
                setSearch(value);
                setSearchOpen(true);
              }}
            />
          </section>
          <aside className="discover-right-rail">
            <section className="right-rail-note">
              <span className="eyebrow">GOOD FINDS, GOOD PEOPLE</span>
              <h2>Made by shops. Found by you.</h2>
              <p>Every look leads back to the independent shop that shared it.</p>
            </section>
            <a className="right-rail-link" href="#top" onClick={(event) => event.preventDefault()}>
              About Fashion Connect <ArrowUpRight size={14} />
            </a>
          </aside>
        </main>
      )}

      <footer className="storefront-footer">
        <span>Fashion Connect</span>
        <span>Discover independent style.</span>
      </footer>

      {(errorMessage || notice) && (
        <div className={`toast ${errorMessage ? "toast-error" : ""}`} role={errorMessage ? "alert" : "status"}>
          <span>{errorMessage || notice}</span>
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => {
              setErrorMessage("");
              setNotice("");
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {authOpen && (
        <AuthDialog
          mode={authMode}
          onClose={() => setAuthOpen(false)}
          onModeChange={setAuthMode}
          onError={showError}
          onNotice={setNotice}
        />
      )}
      {commentsPost && (
        <CommentsDialog
          post={commentsPost}
          session={session}
          accountRole={accountRole}
          onClose={() => setCommentsPost(null)}
          onRequestSignIn={() => {
            setCommentsPost(null);
            setAuthMode("signin");
            setAuthOpen(true);
          }}
          onCommentAdded={(postId) =>
            setPosts((current) =>
              current.map((post) =>
                post.post_id === postId
                  ? { ...post, comment_count: post.comment_count + 1 }
                  : post,
              ),
            )
          }
          onError={showError}
        />
      )}
      {contactShop && (
        <ContactDialog
          shop={contactShop}
          onClose={() => setContactShop(null)}
          onError={showError}
          onNotice={setNotice}
        />
      )}
    </div>
  );
}

function FeedContent({
  posts,
  loading,
  loadingMore,
  hasMore,
  onLoadMore,
  onLike,
  onFavorite,
  onFollow,
  onComments,
  onShare,
  onContact,
  onSearchTag,
}: {
  posts: MomentPost[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  onLike: (post: MomentPost) => Promise<boolean>;
  onFavorite: (post: MomentPost) => void;
  onFollow: (post: MomentPost) => void;
  onComments: (post: MomentPost) => void;
  onShare: (post: MomentPost) => void;
  onContact: (post: MomentPost) => void;
  onSearchTag: (tag: string) => void;
}) {
  if (loading) {
    return <div className="feed-loading" role="status"><LoaderCircle className="spin" size={22} /> Curating the latest looks…</div>;
  }
  if (!posts.length) {
    return (
      <div className="feed-empty">
        <span className="empty-icon"><Clapperboard size={23} /></span>
        <h2>No moments here yet</h2>
        <p>Try another feed or search, or come back when a shop shares something new.</p>
      </div>
    );
  }
  return (
    <div className="feed-list">
      {posts.map((post) => (
        <ReelCard
          key={post.post_id}
          post={post}
          onLike={() => onLike(post)}
          onFavorite={() => onFavorite(post)}
          onFollow={() => onFollow(post)}
          onComments={() => onComments(post)}
          onShare={() => onShare(post)}
          onContact={() => onContact(post)}
          onSearchTag={onSearchTag}
        />
      ))}
      {hasMore && (
        <button className="load-more-button" type="button" disabled={loadingMore} onClick={onLoadMore}>
          {loadingMore ? <LoaderCircle className="spin" size={16} /> : null}
          {loadingMore ? "Finding more looks…" : "Load more looks"}
        </button>
      )}
    </div>
  );
}

function ReelCard({
  post,
  onLike,
  onFavorite,
  onFollow,
  onComments,
  onShare,
  onContact,
  onSearchTag,
}: {
  post: MomentPost;
  onLike: () => Promise<boolean>;
  onFavorite: () => void;
  onFollow: () => void;
  onComments: () => void;
  onShare: () => void;
  onContact: () => void;
  onSearchTag: (tag: string) => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const moreActionsRef = useRef<HTMLDetailsElement>(null);
  const [inView, setInView] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [showLikeBurst, setShowLikeBurst] = useState(false);
  const [likeBurstKey, setLikeBurstKey] = useState(0);
  const likeBurstTimer = useRef<number | null>(null);
  const media = post.media[0];

  useEffect(
    () => () => {
      if (likeBurstTimer.current !== null) {
        window.clearTimeout(likeBurstTimer.current);
      }
    },
    [],
  );

  async function handleLike() {
    const isAddingLike = !post.viewer_liked;
    const updated = await onLike();
    if (!updated || !isAddingLike) return;

    if (likeBurstTimer.current !== null) {
      window.clearTimeout(likeBurstTimer.current);
    }
    setLikeBurstKey((current) => current + 1);
    setShowLikeBurst(true);
    likeBurstTimer.current = window.setTimeout(
      () => setShowLikeBurst(false),
      1400,
    );
  }

  function toggleVideoSound() {
    const video = videoRef.current;
    if (!video) return;

    const nextMuted = !isMuted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
    if (!nextMuted) {
      void video.play().then(
        () => setPlayBlocked(false),
        () => setPlayBlocked(true),
      );
    }
  }

  useEffect(() => {
    if (!cardRef.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting && entry.intersectionRatio >= 0.6),
      { threshold: [0, 0.6, 1] },
    );
    observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!videoRef.current) return;
    if (!inView) {
      videoRef.current.pause();
      return;
    }
    void videoRef.current.play().then(
      () => setPlayBlocked(false),
      () => setPlayBlocked(true),
    );
  }, [inView]);

  const captionParts = post.caption.split(/(#[\w-]+)/g);
  return (
    <article className="reel-card" ref={cardRef}>
      <div className="reel-media">
        {media?.media_type === "video" ? (
          <>
            <video
              ref={videoRef}
              src={mediaUrl(media.public_storage_path)}
              muted={isMuted}
              loop
              playsInline
              preload="metadata"
            />
            <button
              className="video-sound-toggle"
              type="button"
              aria-label={isMuted ? "Turn video sound on" : "Mute video"}
              aria-pressed={!isMuted}
              onClick={toggleVideoSound}
            >
              {isMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
              <span>{isMuted ? "Sound off" : "Sound on"}</span>
            </button>
            {playBlocked && (
              <button
                className="video-play-button"
                type="button"
                onClick={() => {
                  void videoRef.current?.play().then(
                    () => setPlayBlocked(false),
                    () => setPlayBlocked(true),
                  );
                }}
              >
                Play video
              </button>
            )}
          </>
        ) : media ? (
          <img src={mediaUrl(media.public_storage_path)} alt={post.caption || `A look from ${post.owner_name}`} loading="lazy" />
        ) : null}
        {showLikeBurst && (
          <span
            key={likeBurstKey}
            className="like-burst"
            aria-hidden="true"
          >
            ❤️
          </span>
        )}
        <div className="reel-scrim" />
        <div className="reel-content">
          <a className="reel-shop-link" href={`/moments/${encodeURIComponent(post.owner_slug)}`}>
            <span className="reel-avatar">{post.owner_name.slice(0, 1).toUpperCase()}</span>
            <span>
              <strong>{post.owner_name}</strong>
              <small>@{post.owner_slug}</small>
            </span>
            <ArrowUpRight size={15} />
          </a>
          {post.caption.trim() && (
            <p className="reel-caption">
              {captionParts.map((part, index) =>
                part.startsWith("#") ? (
                  <button type="button" key={`${part}-${index}`} onClick={() => onSearchTag(part)}>
                    {part}
                  </button>
                ) : (
                  <span key={`${index}-${part}`}>{part}</span>
                ),
              )}
            </p>
          )}
          <div className="reel-post-meta">
            <span><Store size={13} /> Independent shop</span>
            <span>{new Date(post.published_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
          </div>
        </div>
        <div className="reel-actions">
          <button className={post.viewer_liked ? "is-liked" : ""} type="button" aria-label={post.viewer_liked ? "Unlike post" : "Like post"} onClick={() => void handleLike()}>
            <Heart size={22} fill={post.viewer_liked ? "currentColor" : "none"} />
            <span>{formatCount(post.like_count)}</span>
          </button>
          <button type="button" aria-label="Read comments" onClick={onComments}>
            <MessageCircle size={22} />
            <span>{formatCount(post.comment_count)}</span>
          </button>
          <button className={post.viewer_favorited ? "is-saved" : ""} type="button" aria-label={post.viewer_favorited ? "Remove from saved looks" : "Save look"} onClick={onFavorite}>
            <Bookmark size={21} fill={post.viewer_favorited ? "currentColor" : "none"} />
            <span>Save</span>
          </button>
          <button
            type="button"
            aria-label={post.viewer_following ? "Unfollow shop" : "Follow shop"}
            onClick={onFollow}
          >
            <UsersRound size={21} />
            <span>{post.viewer_following ? "Following" : "Follow"}</span>
          </button>
          <details className="reel-more-actions" ref={moreActionsRef}>
            <summary aria-label="More actions">
              <MoreHorizontal size={21} />
              <span>More</span>
            </summary>
            <div className="reel-more-options">
              <button
                type="button"
                aria-label="Contact shop"
                onClick={() => {
                  if (moreActionsRef.current) moreActionsRef.current.open = false;
                  onContact();
                }}
              >
                <Send size={17} /> Contact
              </button>
              <button
                type="button"
                aria-label="Share shop"
                onClick={() => {
                  if (moreActionsRef.current) moreActionsRef.current.open = false;
                  onShare();
                }}
              >
                <Share2 size={17} /> Share
              </button>
            </div>
          </details>
        </div>
      </div>
    </article>
  );
}

function AuthDialog({
  mode,
  onClose,
  onModeChange,
  onError,
  onNotice,
}: {
  mode: AuthMode;
  onClose: () => void;
  onModeChange: (mode: AuthMode) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) {
      onError("Supabase is not configured for this storefront.");
      return;
    }
    setBusy(true);
    onError("");
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: {
              full_name: fullName.trim(),
              account_type: "shopper",
            },
          },
        });
        if (error) throw error;
        if (!data.session) {
          onNotice("Check your email to confirm your new shopper account.");
          onClose();
        } else {
          onNotice("Your shopper account is ready.");
          onClose();
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        onNotice("Welcome back.");
        onClose();
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not complete sign in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="dialog-card auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button className="dialog-close" type="button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button>
        <div className="dialog-logo"><span className="brand-mark"><Clapperboard size={18} /></span></div>
        <p className="eyebrow">FASHION CONNECT</p>
        <h2 id="auth-title">{mode === "signup" ? "Make room for more style." : "Welcome back."}</h2>
        <p className="dialog-subtitle">{mode === "signup" ? "Create your shopper account to follow shops, save looks, and join the conversation." : "Use the same email and password as your Fashion Connect app account. No second registration is needed."}</p>
        <form className="dialog-form" onSubmit={(event) => void submit(event)}>
          {mode === "signup" && (
            <label>
              Your name
              <input value={fullName} onChange={(event) => setFullName(event.target.value)} autoComplete="name" maxLength={100} required />
            </label>
          )}
          <label>
            Email
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
          </label>
          <label>
            Password
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} required />
          </label>
          <button className="dialog-submit" type="submit" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={17} /> : null}
            {busy ? "One moment…" : mode === "signup" ? "Create shopper account" : "Sign in"}
          </button>
        </form>
        <p className="dialog-switch">
          {mode === "signup" ? "Already a member?" : "New to Fashion Connect?"}
          <button type="button" onClick={() => onModeChange(mode === "signup" ? "signin" : "signup")}>
            {mode === "signup" ? "Sign in" : "Create account"}
          </button>
        </p>
      </section>
    </div>
  );
}

function CommentsDialog({
  post,
  session,
  accountRole,
  onClose,
  onRequestSignIn,
  onCommentAdded,
  onError,
}: {
  post: MomentPost;
  session: Session | null;
  accountRole: string;
  onClose: () => void;
  onRequestSignIn: () => void;
  onCommentAdded: (postId: string) => void;
  onError: (message: string) => void;
}) {
  const [comments, setComments] = useState<MomentComment[]>([]);
  const [loadedPostId, setLoadedPostId] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const loading = loadedPostId !== post.post_id;

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase
      .rpc("get_public_moment_comments", { p_post_id: post.post_id })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) onError(`Could not load comments: ${error.message}`);
        else setComments((data ?? []) as MomentComment[]);
        setLoadedPostId(post.post_id);
      });
    return () => {
      active = false;
    };
  }, [onError, post.post_id]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session?.user) {
      onRequestSignIn();
      return;
    }
    if (!canUseStorefront(accountRole)) {
    onError("Your Fashion Connect account is not active. Please contact support.");
      return;
    }
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase.from("owner_moment_comments").insert({
      owner_id: post.owner_id,
      post_id: post.post_id,
      shopper_id: session.user.id,
      body: body.trim(),
    });
    if (error) onError(`Could not post your comment: ${error.message}`);
    else {
      setBody("");
      onCommentAdded(post.post_id);
      const { data, error: loadError } = await supabase.rpc(
        "get_public_moment_comments",
        { p_post_id: post.post_id },
      );
      if (loadError) onError(`Could not reload comments: ${loadError.message}`);
      else setComments((data ?? []) as MomentComment[]);
    }
    setBusy(false);
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="dialog-card comments-dialog" role="dialog" aria-modal="true" aria-labelledby="comments-title">
        <div className="comments-heading">
          <div>
            <p className="eyebrow">@{post.owner_slug}</p>
            <h2 id="comments-title">The conversation</h2>
          </div>
          <button className="dialog-close inline-close" type="button" aria-label="Close comments" onClick={onClose}><X size={19} /></button>
        </div>
        {post.caption && <p className="comments-post-caption">{post.caption}</p>}
        <div className="comments-list">
          {loading ? (
            <p className="comments-empty"><LoaderCircle className="spin" size={18} /> Loading comments…</p>
          ) : comments.length ? (
            comments.map((comment) => (
              <article className="comment-row" key={comment.comment_id}>
                <span className="comment-avatar">{comment.shopper_name.slice(0, 1).toUpperCase()}</span>
                <div>
                  <strong>{comment.shopper_name}</strong>
                  <p>{comment.body}</p>
                  <time>{new Date(comment.created_at).toLocaleDateString()}</time>
                </div>
              </article>
            ))
          ) : (
            <p className="comments-empty">No comments yet. Start the conversation.</p>
          )}
        </div>
        <form className="comment-form" onSubmit={(event) => void submit(event)}>
          <input value={body} onChange={(event) => setBody(event.target.value)} maxLength={500} placeholder="Share a kind thought…" required />
          <button type="submit" disabled={busy || !body.trim()} aria-label="Post comment">
            {busy ? <LoaderCircle className="spin" size={17} /> : <Send size={17} />}
          </button>
        </form>
        {session?.user && !canUseStorefront(accountRole) && <small className="form-hint">Sign in with your Fashion Connect account to comment.</small>}
      </section>
    </div>
  );
}

function ContactDialog({
  shop,
  onClose,
  onError,
  onNotice,
}: {
  shop: ShopProfile;
  onClose: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase.rpc("send_owner_moment_contact_message", {
      p_owner_id: shop.owner_id,
      p_body: body.trim(),
    });
    if (error) onError(`Could not send your message: ${error.message}`);
    else {
      onNotice(`Your message was sent to ${shop.display_name}.`);
      onClose();
    }
    setBusy(false);
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="dialog-card contact-dialog" role="dialog" aria-modal="true" aria-labelledby="contact-title">
        <button className="dialog-close" type="button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button>
        <span className="contact-dialog-icon"><Send size={20} /></span>
        <p className="eyebrow">CONTACT THE SHOP</p>
        <h2 id="contact-title">Say hello to {shop.display_name}</h2>
        <p className="dialog-subtitle">Your message will be delivered to the shop’s Fashion Connect inbox.</p>
        <form className="dialog-form" onSubmit={(event) => void submit(event)}>
          <label>
            Your message
            <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={2000} rows={5} placeholder="Ask about a look, size, or availability…" required />
          </label>
          <button className="dialog-submit" type="submit" disabled={busy || !body.trim()}>
            {busy ? <LoaderCircle className="spin" size={17} /> : <Send size={16} />}
            {busy ? "Sending…" : "Send message"}
          </button>
        </form>
        <p className="contact-privacy"><Check size={14} /> Only this shop can read your message.</p>
      </section>
    </div>
  );
}
