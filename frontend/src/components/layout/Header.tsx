import React, { useContext } from "react";
import { useLocation, Link } from "react-router-dom";
import { ProjectContext } from "../../App";
import ProjectSelect from "./ProjectSelect";
import "./header.css";

const pageTitles: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/tasks": "Cutover Tasks",
  "/projects": "Projects",
  "/profile": "Profile",
  "/admin": "Admin",
  "/change-requests": "Change Requests",
  "/timeline": "Cutover Timeline",
  "/change-requests/new": "New Change Request",
};

interface HeaderUser {
  email?: string;
  name?: string;
  profilePicture?: string | null;
}

// Avatar initials: first two letters/digits of the email's local part ("admin@…" -> "AD").
function getInitials(email?: string): string {
  const local = String(email || "").split("@")[0] ?? "";
  const chars = local.replace(/[^a-z0-9]/gi, "").slice(0, 2);
  return chars ? chars.toUpperCase() : "?";
}

function MenuIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

interface HeaderProps {
  onToggleMobile: () => void;
}

export default function Header({ onToggleMobile }: HeaderProps) {
  const location = useLocation();
  const title =
    pageTitles[location.pathname] ||
    (location.pathname.startsWith("/change-requests/") ? "Change Request" : "Greenlight");
  const { projects, selectedProjectId, setSelectedProjectId, projectsLoading } =
    useContext(ProjectContext);
  // The Change Requests list carries its own page title, so the header stays bare there.
  const isCrList = location.pathname === "/change-requests";

  // Prefer the stored user (set on login, includes the OAuth profile picture);
  // fall back to the JWT payload.
  const user = React.useMemo<HeaderUser | null>(() => {
    try {
      const raw = localStorage.getItem("user");
      if (raw) return JSON.parse(raw) as HeaderUser;
      const token = localStorage.getItem("token");
      if (!token) return null;
      const parts = token.split(".");
      if (!parts[1]) return null;
      const payload = JSON.parse(atob(parts[1])) as { email?: string; name?: string };
      return { email: payload.email, name: payload.name };
    } catch {
      return null;
    }
  }, []);

  return (
    <header className="dfh h-14 flex items-center justify-between px-4 md:px-6">
      <div className="dfh-left">
        {/* Mobile menu button */}
        <button
          onClick={onToggleMobile}
          className="dfh-menu inline-flex md:hidden"
          aria-label="Toggle menu"
        >
          <MenuIcon />
        </button>
        {isCrList ? null : <h1 className="dfh-title">{title}</h1>}
        {/* Tasks and Timeline are opened from a change request: link back to it. */}
        {(location.pathname === "/tasks" || location.pathname === "/timeline") &&
          projects.find((p) => p.id === selectedProjectId)?.changeRequests?.map((c) => (
            <Link key={c.id} to={`/change-requests/${c.id}`} className="dfh-back" title={c.title}>
              ← CR-{c.number}
            </Link>
          ))}
      </div>
      <div className="dfh-right">
        <ProjectSelect
          projects={projects}
          value={selectedProjectId}
          onChange={(id) => setSelectedProjectId(id || null)}
          loading={projectsLoading}
        />
        {user && (
          <>
            <span className="dfh-divider hidden sm:block" aria-hidden="true" />
            <Link to="/profile" className="dfh-user hidden sm:flex" title={user.email}>
              <span className="dfh-avatar" aria-hidden="true">
                {user.profilePicture ? (
                  <img
                    src={user.profilePicture}
                    alt=""
                    style={{ width: "100%", height: "100%", borderRadius: "inherit", objectFit: "cover" }}
                  />
                ) : (
                  getInitials(user.email)
                )}
              </span>
              {isCrList ? null : <span className="dfh-email">{user.email}</span>}
            </Link>
          </>
        )}
      </div>
    </header>
  );
}
