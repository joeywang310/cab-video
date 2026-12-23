import React from 'react'
import { Composition, Still, registerRoot } from 'remotion'
import { createNewProject } from '../workspace/blueprints'
import { computeTimeline, FPS, type VideoProject } from '../workspace/schema'
import { StudioCover, StudioMovie, type StudioMovieProps } from './StudioMovie'

const fallbackProject: VideoProject = createNewProject({
  id: 'demo-preview',
  workflow: 'ai-hack',
  title: 'AI 骚操作预览',
})

const defaultMovieProps: StudioMovieProps = {
  project: fallbackProject,
  assetUrls: {},
  audioUrls: {},
  bgmUrl: '/coast.m4a',
}

export const WorkspaceRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="StudioMovie"
        component={StudioMovie}
        durationInFrames={300}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={defaultMovieProps}
        calculateMetadata={({ props }) => {
          const tl = computeTimeline(props.project)
          return {
            durationInFrames: tl.totalFrames,
            fps: FPS,
            width: tl.width,
            height: tl.height,
          }
        }}
      />
      <Still
        id="StudioCover"
        component={StudioCover}
        width={1080}
        height={1920}
        defaultProps={{ project: fallbackProject, assetUrls: {} }}
        calculateMetadata={({ props }) => {
          const tl = computeTimeline(props.project)
          return {
            width: tl.width,
            height: tl.height,
          }
        }}
      />
    </>
  )
}

registerRoot(WorkspaceRoot)
