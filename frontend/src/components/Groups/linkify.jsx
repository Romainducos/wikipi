import React from "react"

const URL_PATTERN = /(https?:\/\/[^\s]+)/gi

const linkify = (text = "") => {
  const pieces = String(text).split(URL_PATTERN)

  return pieces.map((piece, index) => {
    if (/^https?:\/\//i.test(piece)) {
      return (
        <a
          key={`${piece}-${index}`}
          href={piece}
          target="_blank"
          rel="noopener noreferrer"
          className="link link-primary"
        >
          {piece}
        </a>
      )
    }
    return <React.Fragment key={`text-${index}`}>{piece}</React.Fragment>
  })
}

export default linkify
