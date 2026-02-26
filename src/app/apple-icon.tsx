import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
    return new ImageResponse(
        (
            <div
                style={{
                    width: "100%",
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "linear-gradient(135deg, #007749 0%, #005a36 100%)",
                    borderRadius: "36px",
                }}
            >
                <svg
                    width="130"
                    height="130"
                    viewBox="0 0 32 32"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                >
                    {/* Gold outer shield */}
                    <path
                        d="M16 0.5L2 5.5v11c0 9 5.8 15.2 14 16.5 8.2-1.3 14-7.5 14-16.5v-11L16 0.5z"
                        fill="#FFB81C"
                    />
                    {/* Green inner shield */}
                    <path
                        d="M16 2.5L4 7v10c0 8 5 13.5 12 14.8 7-1.3 12-6.8 12-14.8V7L16 2.5z"
                        fill="#007749"
                    />
                    {/* Red top-left */}
                    <path
                        d="M5 7.5L16 2.5L16 16Z"
                        fill="#E03C31"
                        opacity="0.6"
                    />
                    {/* Blue top-right */}
                    <path
                        d="M27 7.5L16 2.5L16 16Z"
                        fill="#001489"
                        opacity="0.6"
                    />
                    {/* Gold Y-band */}
                    <path
                        d="M4 12L16 18L28 12"
                        stroke="#FFB81C"
                        strokeWidth="2.5"
                        fill="none"
                    />
                    {/* White checkmark */}
                    <path
                        d="M10.5 16l3.5 3.5L22 12"
                        stroke="white"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        fill="none"
                    />
                </svg>
            </div>
        ),
        { ...size }
    );
}
